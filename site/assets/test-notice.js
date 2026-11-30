(function () {
  var u = 'https://starside.work' + location.pathname + location.search + location.hash
  document.title = '【测试地址】' + document.title
  function link(t, big) {
    var a = document.createElement('a')
    a.href = u
    a.textContent = t
    a.style.cssText = big
      ? 'padding:.7em 1.6em;border:1px solid var(--accent);border-radius:2px;color:var(--accent);text-decoration:none;font-size:16px'
      : 'color:var(--accent);white-space:nowrap'
    return a
  }
  var bar = document.createElement('div')
  bar.style.cssText =
    'position:fixed;left:0;right:0;bottom:0;z-index:99;display:flex;flex-wrap:wrap;gap:.2em 1em;align-items:center;justify-content:center;padding:.55em 1em;background-color:var(--surf-1);border-top:1px solid var(--hair-lit);color:var(--bone);font:13px/1.7 var(--font-cn)'
  bar.append('当前为测试域名，正式站点位于 starside.work ', link('前往正式站'))
  var box = document.createElement('div')
  box.style.cssText =
    'position:fixed;inset:0;z-index:999;display:flex;flex-direction:column;gap:1.4em;align-items:center;justify-content:center;padding:2em;text-align:center;background-color:var(--ink);color:var(--bone);font:15px/1.9 var(--font-cn)'
  var say = document.createElement('p')
  say.textContent = '当前访问的是测试域名。请前往正式地址 starside.work 并更新书签。'
  say.style.cssText = 'margin:0;max-width:32em'
  var stay = document.createElement('button')
  stay.type = 'button'
  stay.disabled = true
  stay.style.cssText =
    'background:none;border:0;color:var(--bone-dim);font:13px/1.7 var(--font-cn);cursor:pointer'
  var n = 5
  stay.textContent = '继续访问测试域名（' + n + '）'
  var t = setInterval(function () {
    n--
    stay.textContent = '继续访问测试域名' + (n ? '（' + n + '）' : '')
    if (!n) {
      clearInterval(t)
      stay.disabled = false
    }
  }, 1000)
  stay.onclick = function () {
    box.remove()
    document.body.appendChild(bar)
  }
  box.append(say, link('前往 starside.work', 1), stay)
  document.body.appendChild(box)
})()
