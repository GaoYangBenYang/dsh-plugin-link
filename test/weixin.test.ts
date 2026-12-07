import test from 'node:test'
import assert from 'node:assert/strict'
import { qrSvg } from '../src/channels/weixin.js'

test('qrSvg 生成带模块方块的 SVG', () => {
  const svg = qrSvg('https://liteapp.weixin.qq.com/q/example?qrcode=abc', { scale: 4, margin: 2 })
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/)
  assert.match(svg, /<\/svg>$/)
  const rects = (svg.match(/<rect/g) ?? []).length
  assert.ok(rects > 50, `模块数量异常：${rects}`)
  assert.ok(svg.includes('fill="#000"'))
})
