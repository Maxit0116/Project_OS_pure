'use strict'

/**
 * Project OS CodeGraph sidecar.
 * Speaks one JSON object per line on stdin/stdout.
 * Does not expose SQL, uninitialize, MCP, or the installer.
 */

const readline = require('node:readline')

const workspaceRoot = process.env.PROJECTOS_CODEGRAPH_ROOT
if (!workspaceRoot) {
  process.stderr.write('codegraph sidecar: PROJECTOS_CODEGRAPH_ROOT is required\n')
  process.exit(1)
}

let CodeGraph = null
let graph = null
let indexState = 'absent'
let lastError = null
let indexing = false
let ensurePromise = null

function loadLibrary() {
  if (CodeGraph) return CodeGraph
  const lib = process.env.PROJECTOS_CODEGRAPH_LIB
  const loaded = lib ? require(lib) : require('@colbymchenry/codegraph')
  CodeGraph = loaded.CodeGraph || loaded.default || loaded
  return CodeGraph
}

function serializeNode(node) {
  if (!node) return null
  return {
    id: node.id,
    kind: node.kind,
    name: node.name,
    qualifiedName: node.qualifiedName,
    filePath: node.filePath,
    language: node.language,
    startLine: node.startLine,
    endLine: node.endLine,
    signature: node.signature,
    visibility: node.visibility,
    isExported: node.isExported === true,
  }
}

function serializeEdge(edge) {
  if (!edge) return null
  return {
    source: edge.source,
    target: edge.target,
    kind: edge.kind,
    line: edge.line,
    provenance: edge.provenance || 'tree-sitter',
  }
}

function pendingPaths() {
  if (!graph) return []
  try {
    return graph.getPendingFiles().map((file) => file.path || file.filePath || String(file))
  } catch {
    return []
  }
}

function statusPayload() {
  const stats = graph ? safeStats() : null
  const health = graph ? safeHealth() : null
  const pending = pendingPaths()
  let extractionVersion = null
  try {
    extractionVersion = graph && typeof graph.getIndexBuildInfo === 'function'
      ? graph.getIndexBuildInfo()?.extractionVersion ?? null
      : null
  } catch {
    extractionVersion = null
  }
  const needsReindex = health && Array.isArray(health.needsReindex) ? health.needsReindex : []
  return {
    available: Boolean(graph) && (indexState === 'complete' || indexState === 'partial'),
    indexState,
    pendingPaths: pending.slice(0, 2000),
    engineVersion: '1.6.7',
    extractionVersion,
    rebuildRecommended: needsReindex.length > 0,
    fileCount: stats?.fileCount ?? 0,
    symbolCount: stats?.nodeCount ?? 0,
    edgeCount: stats?.edgeCount ?? 0,
    failureReason: lastError,
    watching: graph ? Boolean(graph.isWatching && graph.isWatching()) : false,
  }
}

function safeStats() {
  try {
    return graph.getStats()
  } catch {
    return null
  }
}

function safeHealth() {
  try {
    return graph.getIndexHealth()
  } catch {
    return null
  }
}

async function ensureIndex() {
  if (ensurePromise) return ensurePromise
  indexing = true
  indexState = 'indexing'
  lastError = null
  ensurePromise = (async () => {
    const Graph = loadLibrary()
    if (graph) {
      try { graph.unwatch() } catch { /* already stopped */ }
      try { graph.close() } catch { /* already closed */ }
      graph = null
    }
    if (Graph.isInitialized(workspaceRoot)) {
      graph = await Graph.open(workspaceRoot, { sync: true })
    } else {
      graph = await Graph.init(workspaceRoot, { index: true })
    }
    try { graph.watch() } catch { /* watch is best-effort */ }
    const pending = pendingPaths()
    const health = safeHealth()
    indexState = pending.length > 0 || (health && health.needsReindex && health.needsReindex.length > 0)
      ? 'partial'
      : 'complete'
    indexing = false
    return statusPayload()
  })().catch((error) => {
    indexing = false
    indexState = 'failed'
    lastError = error instanceof Error ? error.message : String(error)
    graph = null
    return statusPayload()
  }).finally(() => {
    ensurePromise = null
  })
  return ensurePromise
}

async function rebuildIndex() {
  indexing = true
  indexState = 'indexing'
  lastError = null
  void (async () => {
    const Graph = loadLibrary()
    if (graph) {
      try { graph.unwatch() } catch { /* ignore */ }
      try { graph.close() } catch { /* ignore */ }
      graph = null
    }
    graph = await Graph.recreate(workspaceRoot)
    await graph.indexAll()
    try { graph.watch() } catch { /* ignore */ }
    const pending = pendingPaths()
    indexState = pending.length > 0 ? 'partial' : 'complete'
    indexing = false
  })().catch((error) => {
    indexing = false
    indexState = 'failed'
    lastError = error instanceof Error ? error.message : String(error)
    graph = null
  })
  return statusPayload()
}

function requireReady() {
  if (!graph || indexing || (indexState !== 'complete' && indexState !== 'partial')) {
    const error = new Error(indexState === 'indexing' ? 'indexing' : (lastError || 'unavailable'))
    error.code = 'NOT_READY'
    throw error
  }
}

function lookup(params) {
  requireReady()
  const name = String(params.name || '')
  if (!name) return []
  const exact = graph.getNodesByName(name).map(serializeNode)
  if (exact.length > 0) return exact
  const hits = []
  const seen = new Set()
  for (const row of graph.searchNodes(name, { limit: 32 })) {
    const node = serializeNode(row && row.node)
    if (!node) continue
    if (node.name !== name && node.qualifiedName !== name) continue
    if (seen.has(node.id)) continue
    seen.add(node.id)
    hits.push(node)
  }
  return hits
}

function symbolsInFile(params) {
  requireReady()
  const path = String(params.path || '')
  if (!path) return []
  return graph.getNodesInFile(path).map(serializeNode)
}

function related(params, direction) {
  requireReady()
  const nodeId = String(params.nodeId || '')
  if (!nodeId) return []
  const rows = direction === 'callees'
    ? graph.getCallees(nodeId, params.maxDepth || 1)
    : graph.getCallers(nodeId, params.maxDepth || 1)
  return rows.map((row) => ({
    node: serializeNode(row.node),
    edge: serializeEdge(row.edge),
  }))
}

function impact(params) {
  requireReady()
  const nodeId = String(params.nodeId || '')
  const path = String(params.path || '')
  const radius = nodeId ? graph.getImpactRadius(nodeId, params.maxDepth || 2) : { nodes: new Map(), edges: [], roots: [] }
  const nodes = []
  const source = radius.nodes
  if (source && typeof source.forEach === 'function') {
    source.forEach((node) => nodes.push(serializeNode(node)))
  } else if (Array.isArray(source)) {
    for (const node of source) nodes.push(serializeNode(node))
  }
  const dependents = path ? graph.getFileDependents(path) : []
  return {
    nodes,
    edges: (radius.edges || []).map(serializeEdge),
    truncated: Boolean(radius.truncated),
    confidence: radius.confidence || null,
    dependents,
  }
}

async function context(params) {
  requireReady()
  const query = String(params.query || '')
  const subgraph = await graph.findRelevantContext(query, {
    searchLimit: params.searchLimit || 8,
    traversalDepth: params.traversalDepth || 2,
    maxNodes: params.maxNodes || 24,
  })
  const nodes = []
  if (subgraph.nodes && typeof subgraph.nodes.forEach === 'function') {
    subgraph.nodes.forEach((node) => nodes.push(serializeNode(node)))
  }
  return {
    nodes,
    edges: (subgraph.edges || []).map(serializeEdge),
    roots: subgraph.roots || [],
    confidence: subgraph.confidence || null,
    truncated: Boolean(subgraph.truncated),
  }
}

function fileFacts(params) {
  requireReady()
  const path = String(params.path || '')
  const nodes = graph.getNodesInFile(path).map(serializeNode)
  const callers = []
  const callees = []
  for (const node of nodes) {
    if (!node || (node.kind !== 'function' && node.kind !== 'method' && node.kind !== 'class')) continue
    for (const row of graph.getCallers(node.id, 1)) {
      callers.push({ node: serializeNode(row.node), edge: serializeEdge(row.edge), target: node })
    }
    for (const row of graph.getCallees(node.id, 1)) {
      callees.push({ node: serializeNode(row.node), edge: serializeEdge(row.edge), target: node })
    }
  }
  let unresolved = []
  try {
    unresolved = graph.getUnresolvedReferencesInFile(path, 50).map((item) => ({
      path,
      reason: 'unresolved_reference',
      name: item.name || item.referenceName || null,
    }))
  } catch {
    unresolved = []
  }
  let cycles = []
  try {
    cycles = (graph.findCircularDependencies() || [])
      .filter((group) => Array.isArray(group) && group.includes(path))
      .slice(0, 8)
      .map((group) => group.filter((item) => typeof item === 'string').slice(0, 16))
      .filter((group) => group.length >= 2)
  } catch {
    cycles = []
  }
  return { nodes, callers, callees, unresolved, cycles, pending: pendingPaths().includes(path) }
}

function scanEvidence() {
  requireReady()
  const routes = []
  try {
    const manifest = graph.getRoutingManifest(80, true)
    if (manifest && Array.isArray(manifest.entries)) {
      for (const entry of manifest.entries.slice(0, 40)) {
        if (!entry || typeof entry.handlerFile !== 'string') continue
        routes.push({
          url: typeof entry.url === 'string' ? entry.url : '',
          handler: typeof entry.handler === 'string' ? entry.handler : '',
          handlerFile: entry.handlerFile,
          handlerLine: typeof entry.handlerLine === 'number' ? entry.handlerLine : 1,
          routeFile: typeof entry.routeFile === 'string' ? entry.routeFile : entry.handlerFile,
          routeLine: typeof entry.routeLine === 'number' ? entry.routeLine : 1,
        })
      }
    }
  } catch {
    /* routing manifest is optional */
  }

  const files = []
  try {
    for (const file of graph.getFiles() || []) {
      if (file && typeof file.path === 'string') files.push(file.path)
    }
  } catch {
    /* ignore */
  }

  const dependencies = []
  const widelyCalled = []
  for (const filePath of files.slice(0, 240)) {
    let deps = []
    try { deps = graph.getFileDependencies(filePath) || [] } catch { deps = [] }
    for (const to of deps) {
      if (typeof to !== 'string' || to === filePath) continue
      dependencies.push({ from: filePath, to })
      if (dependencies.length >= 80) break
    }
    let dependents = []
    try { dependents = graph.getFileDependents(filePath) || [] } catch { dependents = [] }
    const count = dependents.filter((item) => typeof item === 'string').length
    if (count >= 2) widelyCalled.push({ path: filePath, dependents: count })
    if (dependencies.length >= 80 && widelyCalled.length >= 40) break
  }
  widelyCalled.sort((a, b) => b.dependents - a.dependents)

  let cycles = []
  try {
    cycles = (graph.findCircularDependencies() || [])
      .slice(0, 12)
      .map((group) => (Array.isArray(group) ? group.filter((item) => typeof item === 'string').slice(0, 16) : []))
      .filter((group) => group.length >= 2)
  } catch {
    cycles = []
  }

  return {
    routes,
    dependencies: dependencies.slice(0, 80),
    widelyCalled: widelyCalled.slice(0, 20),
    cycles,
  }
}

async function dispatch(method, params) {
  switch (method) {
    case 'ensureIndex':
      return ensureIndex()
    case 'status':
      return statusPayload()
    case 'lookup':
      return lookup(params || {})
    case 'symbolsInFile':
      return symbolsInFile(params || {})
    case 'callers':
      return related(params || {}, 'callers')
    case 'callees':
      return related(params || {}, 'callees')
    case 'impact':
      return impact(params || {})
    case 'context':
      return context(params || {})
    case 'fileFacts':
      return fileFacts(params || {})
    case 'scanEvidence':
      return scanEvidence()
    case 'rebuild':
      return rebuildIndex()
    case 'shutdown':
      if (graph) {
        try { graph.unwatch() } catch { /* ignore */ }
        try { graph.close() } catch { /* ignore */ }
        graph = null
      }
      indexState = 'absent'
      return { ok: true }
    default: {
      const error = new Error(`unknown method: ${method}`)
      error.code = 'UNKNOWN_METHOD'
      throw error
    }
  }
}

function write(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

async function main() {
  try {
    loadLibrary()
  } catch (error) {
    write({ event: 'ready', ok: false, error: error instanceof Error ? error.message : String(error) })
    process.exit(1)
  }
  indexState = 'indexing'
  write({ event: 'ready', ok: true })
  void ensureIndex()
  const rl = readline.createInterface({ input: process.stdin })
  for await (const line of rl) {
    if (!line.trim()) continue
    let request
    try {
      request = JSON.parse(line)
    } catch {
      write({ ok: false, error: 'invalid json' })
      continue
    }
    try {
      const result = await dispatch(request.method, request.params)
      write({ id: request.id, ok: true, result })
      if (request.method === 'shutdown') process.exit(0)
    } catch (error) {
      write({
        id: request.id,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        code: error && error.code ? error.code : 'ERROR',
      })
    }
  }
}

main().catch((error) => {
  process.stderr.write(`codegraph sidecar: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exit(1)
})
