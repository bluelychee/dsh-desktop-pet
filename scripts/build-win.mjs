'use strict'

// 产物：
//   全量包  release/DSH-Pet-<版本>-win-x64.zip        （Electron 运行时 + app，约 110 MB）
//   更新包  release/DSH-Pet-<版本>-update-win-x64.zip （只有 DSH-Pet/resources/app，几十 KB）
//
// 用法：
//   npm run build:win    两个包都打（Electron 运行时已缓存时也不重新下载）
//   npm run build:app    只打更新包，不碰运行时和已有的全量包
//   node scripts/build-win.mjs --full   只打算全量包（同时会刷新更新包）
//
// 更新包解压到全量包解压出来的同一级目录（即包含 DSH-Pet/ 的那个目录）即可覆盖程序代码。
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
const VERSION = pkg.version
const ELECTRON_VERSION = '33.4.11'
const ZIP_NAME = `electron-v${ELECTRON_VERSION}-win32-x64.zip`
const CACHE_DIR = path.join(ROOT, '.cache')
const CACHE_ZIP = path.join(CACHE_DIR, ZIP_NAME)
const RELEASE_DIR = path.join(ROOT, 'release')
const APP_DIR = path.join(RELEASE_DIR, 'DSH-Pet')
const OUT_FULL_ZIP = path.join(RELEASE_DIR, `DSH-Pet-${VERSION}-win-x64.zip`)
const OUT_UPDATE_ZIP = path.join(RELEASE_DIR, `DSH-Pet-${VERSION}-update-win-x64.zip`)

const args = process.argv.slice(2)
const appOnly = args.includes('--app-only')
const fullOnly = args.includes('--full')

const MIRRORS = [
  `https://npmmirror.com/mirrors/electron/${ELECTRON_VERSION}/${ZIP_NAME}`,
  `https://github.com/electron/electron/releases/download/v${ELECTRON_VERSION}/${ZIP_NAME}`,
]

async function download(url, target) {
  console.log(`download: ${url}`)
  const response = await fetch(url, { redirect: 'follow' })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  if (!response.body) throw new Error('empty response body')

  const total = Number(response.headers.get('content-length') || 0)
  let received = 0
  let lastTick = 0
  const file = fs.createWriteStream(target)

  for await (const chunk of response.body) {
    file.write(chunk)
    received += chunk.length
    const now = Date.now()
    if (now - lastTick > 1500) {
      lastTick = now
      const mb = (received / 1024 / 1024).toFixed(1)
      const totalMb = total ? (total / 1024 / 1024).toFixed(1) : '?'
      console.log(`  ${mb} MB / ${totalMb} MB`)
    }
  }

  await new Promise((resolve, reject) => {
    file.end((error) => (error ? reject(error) : resolve()))
  })

  if (received < 50 * 1024 * 1024) {
    throw new Error(`download too small: ${received} bytes`)
  }
}

async function ensureElectronZip() {
  fs.mkdirSync(CACHE_DIR, { recursive: true })
  if (fs.existsSync(CACHE_ZIP) && fs.statSync(CACHE_ZIP).size > 50 * 1024 * 1024) {
    return
  }
  for (const url of MIRRORS) {
    try {
      await download(url, CACHE_ZIP)
      return
    } catch (error) {
      console.warn(`failed: ${url} (${error.message})`)
      try { fs.unlinkSync(CACHE_ZIP) } catch {}
    }
  }
  throw new Error('could not download the Electron Windows runtime')
}

function copyAppFiles() {
  const appResources = path.join(APP_DIR, 'resources', 'app')
  fs.rmSync(appResources, { recursive: true, force: true })
  fs.mkdirSync(appResources, { recursive: true })

  fs.cpSync(path.join(ROOT, 'src'), path.join(appResources, 'src'), { recursive: true })
  fs.cpSync(path.join(ROOT, 'assets'), path.join(appResources, 'assets'), { recursive: true })

  const appPackage = {
    name: pkg.name,
    version: pkg.version,
    description: pkg.description,
    main: pkg.main,
    author: pkg.author,
    license: pkg.license,
  }
  fs.writeFileSync(path.join(appResources, 'package.json'), JSON.stringify(appPackage, null, 2) + '\n')
}

function finalizeFullApp() {
  const readme = path.join(ROOT, 'README.md')
  if (fs.existsSync(readme)) fs.copyFileSync(readme, path.join(APP_DIR, 'README.md'))

  const defaultApp = path.join(APP_DIR, 'resources', 'default_app.asar')
  if (fs.existsSync(defaultApp)) fs.rmSync(defaultApp)

  const electronExe = path.join(APP_DIR, 'electron.exe')
  const petExe = path.join(APP_DIR, 'DSH-Pet.exe')
  if (fs.existsSync(electronExe)) fs.renameSync(electronExe, petExe)
  if (!fs.existsSync(petExe)) throw new Error('electron.exe missing after extraction')
}

function writeSha256(file) {
  const hash = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  fs.writeFileSync(`${file}.sha256`, `${hash}  ${path.basename(file)}\n`)
  console.log(`sha256: ${hash}`)
}

// python 的 zipfile CLI 会把 source 的最后一段当根目录名（DSH-Pet/resources/app 变成 app/），
// 所以这里显式指定 zip 内的前缀：更新包解压后才能正好覆盖 DSH-Pet/resources/app。
function zipTree(outFile, source, prefix, compress) {
  const script = `
import os, sys, zipfile
out, source, prefix, compress = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4] == '1'
mode = zipfile.ZIP_DEFLATED if compress else zipfile.ZIP_STORED
count = 0
with zipfile.ZipFile(out, 'w', mode) as archive:
    for root, dirs, files in os.walk(source):
        for name in files:
            full = os.path.join(root, name)
            relative = os.path.relpath(full, source)
            arcname = os.path.join(prefix, relative).replace(os.sep, '/')
            archive.write(full, arcname)
            count += 1
print('entries', count)
`.trim()
  execFileSync('python3', ['-c', script, outFile, source, prefix, compress ? '1' : '0'], {
    cwd: RELEASE_DIR,
    stdio: 'inherit',
  })
}

function report(file) {
  const size = fs.statSync(file).size
  console.log(`done: ${file} (${(size / 1024 / 1024).toFixed(1)} MB)`)
}

async function buildFull() {
  await ensureElectronZip()

  fs.rmSync(APP_DIR, { recursive: true, force: true })
  fs.mkdirSync(APP_DIR, { recursive: true })
  fs.rmSync(OUT_FULL_ZIP, { force: true })

  console.log('extract Electron runtime...')
  execFileSync('python3', ['-m', 'zipfile', '-e', CACHE_ZIP, APP_DIR], { stdio: 'inherit' })

  console.log('copy app...')
  copyAppFiles()
  finalizeFullApp()

  console.log('create full package...')
  zipTree(OUT_FULL_ZIP, 'DSH-Pet', 'DSH-Pet', true)
  writeSha256(OUT_FULL_ZIP)
  report(OUT_FULL_ZIP)
}

function buildUpdate() {
  fs.mkdirSync(APP_DIR, { recursive: true })
  fs.rmSync(OUT_UPDATE_ZIP, { force: true })

  console.log('copy app for update package...')
  copyAppFiles()

  console.log('create update package...')
  zipTree(OUT_UPDATE_ZIP, 'DSH-Pet/resources/app', 'DSH-Pet/resources/app', true)
  writeSha256(OUT_UPDATE_ZIP)
  report(OUT_UPDATE_ZIP)
}

async function main() {
  if (appOnly) {
    buildUpdate()
    return
  }
  if (fullOnly) {
    await buildFull()
    return
  }
  await buildFull()
  buildUpdate()
}

main().catch((error) => {
  console.error('build failed:', error)
  process.exit(1)
})
