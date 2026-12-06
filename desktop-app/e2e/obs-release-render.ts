import { expect } from '@playwright/test'
import { spawn, execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, openSync, closeSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

export async function openObsRelease(binary: string, caption: { path: string; browserUrl: string }) {
  const evidence = resolve('qa-evidence')
  const home = mkdtempSync(join(tmpdir(), 'vocalume-obs-'))
  const windows = process.platform === 'win32'
  const mac = process.platform === 'darwin'
  const root = windows ? resolve(dirname(binary), '../../config/obs-studio')
    : join(home, mac ? 'Library/Application Support/obs-studio' : 'obs-studio')
  const config = join(root, 'plugin_config/obs-websocket')
  const password = randomBytes(24).toString('hex')
  const port = 44609
  mkdirSync(evidence, { recursive: true })
  mkdirSync(config, { recursive: true })
  writeFileSync(join(config, 'config.json'), JSON.stringify({
    first_load: false, server_enabled: true, server_port: port, auth_required: true, server_password: password, alerts_enabled: false
  }), { mode: 0o600 })
  writeFileSync(join(root, 'user.ini'), '[General]\nFirstRun=true\n')
  const legacyWebSocket = `[OBSWebSocket]\nFirstLoad=false\nServerEnabled=true\nServerPort=${port}\nAuthRequired=true\nServerPassword=${password}\nAlertsEnabled=false\n`
  writeFileSync(join(root, 'global.ini'), '[General]\nFirstRun=true\nBrowserHWAccel=false\nMacOSPermissionsDialogLastShown=999\n' + (windows || mac ? '' : legacyWebSocket), { mode: 0o600 })
  const log = openSync(join(evidence, 'obs.log'), 'w')
  const processHandle = spawn(binary, [
    ...(windows ? ['--portable'] : []), '--multi', '--disable-shutdown-check', '--disable-updater', '--disable-missing-files-check'
  ], { cwd: dirname(binary), env: { ...process.env, XDG_CONFIG_HOME: home, ...(mac ? { HOME: home, CFFIXED_USER_HOME: home } : {}) }, stdio: ['ignore', log, log] })
  closeSync(log)

  type Response = { requestStatus: { result: boolean; comment?: string }; responseData?: Record<string, any> }
  const pending = new Map<string, (reply: Response) => void>()
  const digest = (text: string) => createHash('sha256').update(text).digest('base64')
  let socket: WebSocket | undefined
  let nextId = 0
  const close = () => {
    socket?.close()
    processHandle.kill()
  }
  try {
    await expect.poll(async () => {
      if (processHandle.exitCode !== null || processHandle.signalCode) throw Error('OBS exited during startup')
      return new Promise<boolean>(resolve => {
        const attempt = new WebSocket('ws://127.0.0.1:' + port)
        const timer = setTimeout(() => { attempt.close(); resolve(false) }, 1000)
        attempt.addEventListener('error', () => { clearTimeout(timer); resolve(false) })
        attempt.addEventListener('message', event => {
          const { op, d } = JSON.parse(event.data)
          if (op === 0) {
            const { salt, challenge } = d.authentication
            attempt.send(JSON.stringify({ op: 1, d: { rpcVersion: 1, authentication: digest(digest(password + salt) + challenge) } }))
          } else if (op === 2) {
            clearTimeout(timer)
            socket = attempt
            resolve(true)
          } else if (op === 7) {
            pending.get(d.requestId)?.(d)
          }
        })
      })
    }, { timeout: 60_000 }).toBe(true)

    const call = (requestType: string, requestData = {}) => new Promise<Record<string, any>>((resolve, reject) => {
      const requestId = String(++nextId)
      const timer = setTimeout(() => {
        pending.delete(requestId)
        reject(new Error('OBS timeout: ' + requestType))
      }, 8000)
      pending.set(requestId, reply => {
        pending.delete(requestId)
        clearTimeout(timer)
        if (reply.requestStatus.result) resolve(reply.responseData ?? {})
        else reject(new Error(requestType + ': ' + reply.requestStatus.comment))
      })
      socket!.send(JSON.stringify({ op: 6, d: { requestId, requestType, requestData } }))
    })

    const { obsVersion } = await call('GetVersion')
    const { currentProgramSceneName: sceneName } = await call('GetCurrentProgramScene')
    const { inputKinds } = await call('GetInputKindList')
    const nativeKind = (inputKinds as string[]).filter(kind => /^text_ft2_source(?:_v\d+)?$/.test(kind)).sort().at(-1)
    const inputKind = windows ? 'browser_source' : nativeKind
    expect(inputKind).toBeTruthy()
    const inputSettings = windows
      ? { url: caption.browserUrl, width: 1280, height: 480, shutdown: false }
      : { from_file: true, text_file: caption.path, font: { face: mac ? 'Arial Unicode MS' : 'Noto Sans CJK KR', style: 'Regular', size: 36 } }
    await call('CreateInput', { sceneName, inputKind, inputSettings, inputName: 'VocaLume QA', sceneItemEnabled: true })
    console.log(`OBS ${obsVersion} actual ${inputKind} in scene ${sceneName}`)
    const assertFrame = async (name: string, expected: boolean) => {
      await expect.poll(async () => {
        const { imageData } = await call('GetSourceScreenshot', { sourceName: sceneName, imageFormat: 'png', imageWidth: 1280 })
        const path = join(evidence, 'obs-' + name + '.png')
        writeFileSync(path, Buffer.from(imageData.split(',')[1], 'base64'))
        return execFileSync('python', ['-c',
          'from PIL import Image; import sys; print(Image.open(sys.argv[1]).convert("RGB").getbbox() is not None)', path
        ], { encoding: 'utf8' }).trim() === 'True'
      }, { timeout: 30_000 }).toBe(expected)
    }
    return { assertFrame, close }
  } catch (error) {
    close()
    throw error
  }
}
