// Run with the installed VocaLume executable in Node mode.
const { constants, accessSync, chmodSync, closeSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const { dirname, join, resolve } = require('node:path');
const { homedir } = require('node:os');

const validOrigin = /^chrome-extension:\/\/[a-p]{32}\/$/;
const defaultExecutable = 'VocaLume.app/Contents/MacOS/VocaLume';
const quote = value => "'" + value.replace(/'/g, "'\\''") + "'";
const browsers = ['Google/Chrome', 'Google/ChromeForTesting', 'Microsoft Edge', 'com.operasoftware.OperaGX'];

function readRegistration(file) {
  try { return readFileSync(file, 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
function writeConfig(path, content, mode = 0o600, current) {
  const temporary = path + '.' + randomUUID();
  // Exclusive creation must succeed before any cleanup is allowed.
  const fd = openSync(temporary, 'wx', mode);
  let created, writing = true;
  const sameTemporary = () => {
    const file = lstatSync(temporary, { bigint: true });
    return created && file.dev === created.dev && file.ino === created.ino;
  };
  try {
    created = fstatSync(fd, { bigint: true });
    writeFileSync(fd, content);
    writing = false;
    closeSync(fd);
    if (!sameTemporary()) throw new Error('The temporary file changed. Please try again.');
    if (current && !current()) throw new Error('The browser registration changed. Please try again.');
    renameSync(temporary, path);
  } catch (error) {
    if (writing) {
      try { closeSync(fd); } catch { /* Keep the original write error. */ }
    }
    try { if (sameTemporary()) unlinkSync(temporary); } catch { /* Preserve the original error. */ }
    throw error;
  }
}
function installMac({ extensionId, app = process.execPath, home = homedir() }) {
  if (typeof extensionId !== 'string' || !/^[a-p]{32}$/.test(extensionId)) throw new Error('Expected a 32-character Chromium extension ID');
  const executable = resolve(app);
  if (!/\.app\/Contents\/MacOS\/[^/\r\n]+$/.test(executable.replaceAll('\\', '/'))) {
    throw new Error('Run the installer using the executable inside your VocaLume.app');
  }
  accessSync(executable, constants.X_OK);
  try { accessSync(join(dirname(executable), '../Resources/bridge-scripts/bin/capture-claim-helper'), constants.X_OK); }
  catch { throw new Error('Install the matching VocaLume Mac App before registering the extension'); }
  const applicationSupport = join(home, 'Library/Application Support');
  const support = join(applicationSupport, 'JapaneseLiveCaption');
  const launcher = join(support, 'launch-native');
  const languageLauncher = join(support, 'launch-native-language');

  // Check every existing registration before replacing shared launchers or any browser's allowlist.
  const origin = `chrome-extension://${extensionId}/`;
  const registrations = [];
  for (const browser of browsers) {
    const folder = join(applicationSupport, browser, 'NativeMessagingHosts');
    for (const [name, description, path] of [
      ['org.jtl.companion', 'VocaLume local desktop connection', launcher],
      ['org.jtl.ui_language', 'VocaLume interface language', languageLauncher]
    ]) {
      const file = join(folder, name + '.json');
      const prepare = () => {
        const raw = readRegistration(file);
        let previous;
        try { previous = raw === undefined ? { allowed_origins: [] } : JSON.parse(raw.replace(/^\uFEFF/, '')); }
        catch (error) { if (!(error instanceof SyntaxError)) throw error; }
        if (!Array.isArray(previous?.allowed_origins) ||
            (Object.hasOwn(previous, 'name') && previous.name !== name) ||
            (Object.hasOwn(previous, 'type') && previous.type !== 'stdio')) {
          throw new Error('Back up and repair the existing ' + browser + ' registration for ' + name + ' before retrying.');
        }
        const allowed = new Set([origin, ...previous.allowed_origins.filter(value => typeof value === 'string' && validOrigin.test(value))]);
        return { raw, manifest: { name, description, path, type: 'stdio', allowed_origins: [...allowed].sort() } };
      };
      prepare();
      registrations.push({ file, prepare, browser, name });
    }
  }

  mkdirSync(support, { recursive: true, mode: 0o700 });
  chmodSync(support, 0o700);
  writeConfig(join(support, 'native-host.cjs'), readFileSync(join(__dirname, 'windows-host.cjs')));
  writeConfig(join(support, 'capture-lease.mjs'), readFileSync(join(__dirname, 'capture-lease.mjs')));
  writeConfig(join(support, 'app-executable'), executable + '\n');
  writeConfig(launcher, [
    '#!/bin/sh',
    'support=' + quote(support),
    'IFS= read -r executable < "$support/app-executable" || executable=',
    'if [ ! -x "$executable" ]; then executable="$HOME/Applications/' + defaultExecutable + '"; fi',
    'if [ ! -x "$executable" ]; then executable="/Applications/' + defaultExecutable + '"; fi',
    'if [ ! -x "$executable" ]; then echo "Open the installed VocaLume App, then reload the extension." >&2; exit 1; fi',
    'if [ "$1" = --ui-language ]; then exec /usr/bin/env ELECTRON_RUN_AS_NODE=1 "$executable" "$support/native-host.cjs" --ui-language; fi',
    'exec /usr/bin/env ELECTRON_RUN_AS_NODE=1 "$executable" "$support/native-host.cjs"',
    ''
  ].join('\n'), 0o700);
  writeConfig(languageLauncher, '#!/bin/sh\nexec ' + quote(launcher) + ' --ui-language\n', 0o700);
  for (const [index, { file, prepare, browser, name }] of registrations.entries()) {
    try {
      mkdirSync(dirname(file), { recursive: true });
      // The earlier check was only preflight. Honour later grants and revocations.
      const { raw, manifest } = prepare();
      writeConfig(file, JSON.stringify(manifest, null, 2) + '\n', 0o600, () => readRegistration(file) === raw);
    } catch (error) {
      error.message += ` This attempt wrote both shared launchers and ${index} of ${registrations.length} browser registrations before failing at ${browser} (${name}).`;
      throw error;
    }
  }
  return launcher;
}

module.exports = { installMac };
if (require.main === module) {
  try {
    if (process.platform !== 'darwin') throw new Error('This installer runs on macOS.');
    installMac({ extensionId: process.argv[2] });
    console.log('VocaLume connected. Reload the extension and choose desktop mode.');
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
