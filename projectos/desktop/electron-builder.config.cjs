// electron-builder configuration (was electron-builder.yml). Signing follows what the machine has:
// - A Developer ID: set CSC_NAME to the identity in the login keychain without its prefix
//   ("Jane Doe (TEAMID1234)" for "Developer ID Application: Jane Doe (TEAMID1234)"), or
//   CSC_LINK and CSC_KEY_PASSWORD (a .p12). The app is then signed with it under the hardened runtime,
//   and notarized when APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID are also set, so a
//   downloaded copy opens without the "unidentified developer" warning, and the Keychain stops asking
//   after each update.
// - Nothing set: electron-builder leaves it unsigned and scripts/adhoc-sign.cjs signs it ad hoc, as
//   before (not notarized; the first launch of a downloaded copy needs right-click, Open).
const signing = Boolean(process.env.CSC_NAME || process.env.CSC_LINK)
const notarizing = signing &&
  Boolean(process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD && process.env.APPLE_TEAM_ID)

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'com.projectos.app',
  productName: 'Project OS',
  directories: { output: 'release', buildResources: 'build' },
  // build/icon.* currently mirrors stock Electron until post-MVP Project OS logo.
  // electron-builder picks build/icon.* automatically for mac/win/linux.
  files: [
    'out/**/*',
    'package.json',
    // Apple silicon only: unused Intel / other-platform node-pty prebuilds trip the
    // macOS "component will not work with a future release" warning.
    '!**/node_modules/node-pty/prebuilds/darwin-x64/**',
    '!**/node_modules/node-pty/prebuilds/win32-*/**',
    '!**/node_modules/node-pty/prebuilds/linux-*/**',
  ],
  // node-pty ships a darwin-arm64 prebuild, so nothing needs compiling at package time
  // (the rebuild step needs node-gyp, which fails without Python distutils).
  npmRebuild: false,
  // Copy the arm64 CodeGraph runtime, drop Intel leftovers, then fail if any Mach-O lacks arm64.
  afterPack: 'scripts/after-pack.cjs',
  afterSign: signing ? 'scripts/verify-signature.cjs' : 'scripts/adhoc-sign.cjs',
  // Files that are spawned or executed cannot run from inside app.asar.
  asarUnpack: [
    '**/node_modules/node-pty/**',
    '**/node_modules/typescript/**',
    '**/node_modules/typescript-language-server/**',
    '**/native/**/*.node',
    '**/codegraph-runtime/**',
  ],
  extraResources: [
    { from: '../../sample-graph-saas', to: 'sample-graph-saas', filter: ['**/*'] },
    // Runtime Dock/About helpers; mac .app icon itself comes from build/icon.icns via buildResources.
    { from: 'build/icon.png', to: 'icon.png' },
    { from: 'build/icon.icns', to: 'icon.icns' },
    { from: 'native/build/trackpad_contact.node', to: 'trackpad_contact.node' },
    { from: 'codegraph-runtime-staging/code-graph', to: 'code-graph' },
    { from: 'codegraph-runtime-staging/NOTICE-codegraph.md', to: 'NOTICE-codegraph.md' },
  ],
  mac: {
    ...(signing ? {} : { identity: null }),
    // Apple silicon only. Intel Macs are out of scope; shipping x64 would trip the Rosetta warning.
    target: [
      { target: 'dmg', arch: ['arm64'] },
      { target: 'zip', arch: ['arm64'] },
    ],
    artifactName: '${productName}-${version}-${arch}.${ext}',
    category: 'public.app-category.developer-tools',
    hardenedRuntime: signing,
    ...(signing
      ? { entitlements: 'signing/entitlements.mac.plist', entitlementsInherit: 'signing/entitlements.mac.plist' }
      : {}),
    notarize: notarizing,
    gatekeeperAssess: false,
    extendInfo: {
      NSCameraUsageDescription: 'Project OS uses the camera for hand gesture control in the Function Map.',
      NSMicrophoneUsageDescription:
        'Project OS uses the microphone for the voice assistant wake word and chat voice input.',
    },
  },
}
