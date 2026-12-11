// 模拟生产版回执复核固定入口冷开：用 gzip 静态服务器，追踪文件选择可用前的 JS 响应。
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')

const root = path.resolve(__dirname, '..', 'dist')
const types = new Map([['.js', 'text/javascript'], ['.html', 'text/html'], ['.css', 'text/css']])
const server = http.createServer((req, res) => {
  const urlPath = req.url.split('?')[0]
  let file = path.join(root, urlPath === '/' ? 'index.html' : urlPath)
  if (!file.startsWith(root)) { res.statusCode = 403; return res.end() }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(root, 'index.html')
  const buf = fs.readFileSync(file)
  const ext = path.extname(file)
  res.setHeader('content-type', types.get(ext) ?? 'application/octet-stream')
  if (ext === '.js' && req.headers['accept-encoding']?.includes('gzip')) {
    res.setHeader('content-encoding', 'gzip')
    res.end(zlib.gzipSync(buf)) // 默认 level 6，贴近常见静态服务
  } else {
    res.end(buf)
  }
})

server.listen(4181, '127.0.0.1', async () => {
  const base = 'http://127.0.0.1:4181'
  const wireSizes = new Map()
  async function fetchJs(p) {
    if (wireSizes.has(p)) return
    // 直接统计 socket 上实际收到的字节，不经过任何自动解压
    const bytes = await new Promise((resolve, reject) => {
      const req = http.get(base + p, { headers: { 'accept-encoding': 'gzip' } }, res => {
        const chunks = []
        res.on('data', c => chunks.push(c))
        res.on('end', () => resolve({
          len: Buffer.concat(chunks).length,
          encoding: res.headers['content-encoding'] ?? null,
        }))
      })
      req.on('error', reject)
    })
    wireSizes.set(p, bytes)
  }
  // 1) 入口 HTML
  const html = await (await fetch(base + '/handover/review')).text()
  const entry = [...html.matchAll(/src="(\/assets\/[^"]+\.js)"/g)].map(m => m[1])
  const preload = [...html.matchAll(/href="(\/assets\/[^"]+\.js)"/g)].map(m => m[1])
  // 2) 静态闭包：入口脚本 + modulepreload + 路由块及其静态 import（文件选择可用前）
  const closure = new Set([...entry, ...preload])
  // 路由级块名从 dist 清单匹配 ReceiptReview
  const assets = fs.readdirSync(path.join(root, 'assets'))
  const routeChunk = '/assets/' + assets.find(a => a.startsWith('ReceiptReview'))
  const queue = [routeChunk]
  const seen = new Set()
  while (queue.length) {
    const p = queue.pop()
    if (seen.has(p)) continue
    seen.add(p)
    closure.add(p)
    const t = fs.readFileSync(path.join(root, p), 'utf8')
    for (const m of t.matchAll(/from"(\.\/[^"]+\.js)"/g)) {
      queue.push('/assets/' + m[1].slice(2))
    }
  }
  // 3) 动态 import 的块不计入（fileReceipt / local-service / download 等）
  for (const p of closure) await fetchJs(p)
  let total = 0
  for (const [p, info] of wireSizes) { total += info.len; console.log(p, info.encoding, info.len) }
  console.log('TOTAL gzip wire bytes before file pick:', total)
  console.log('fileReceipt in closure?', [...closure].some(p => p.includes('fileReceipt')))
  console.log('local-service in closure?', [...closure].some(p => p.includes('local-service')))
  server.close()
})
