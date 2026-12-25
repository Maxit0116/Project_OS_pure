const processShim = {
  env: {},
  argv: [] as string[],
  pid: 0,
  platform: 'browser',
  versions: { node: '0.0.0' },
  cwd() {
    return '/'
  },
  stdout: { write() {} },
  stderr: { write() {} },
}

export default processShim
export const env = processShim.env
export const argv = processShim.argv
export const pid = processShim.pid
export const platform = processShim.platform
export const versions = processShim.versions
export const cwd = processShim.cwd
export const stdout = processShim.stdout
export const stderr = processShim.stderr
