// Run with node tests/boot.cjs. Only the in-memory preview receives requests.
const assert = require('node:assert/strict')
const { setTimeout: wait } = require('node:timers/promises')
const { chromium } = require('playwright')
const { start } = require('./preview.cjs')

function barrier() {
  let release
  const promise = new Promise(resolve => { release = resolve })
  return { promise, release }
}

// Hold back the final index packet independently of GPU speed. Populate
// derived fixture fields through the same state endpoint as the preview.
async function delayedIndex(server, url) {
  const state = await fetch(url+'/api', {method:'POST', headers:{Origin:url},
    body:JSON.stringify({op:'state', startup:true})}).then(r=>r.json())
  const [serve] = server.listeners('request')
  let gate
  server.removeListener('request', serve)
  server.on('request', async (req,res)=>{
    if(!gate || req.url!=='/api' || req.method!=='POST' || req.headers.origin!==url)
      return serve(req,res)
    const current = gate
    gate = undefined
    req.resume()
    res.writeHead(200, {'Content-Type':'application/x-ndjson; charset=utf-8'})
    const stages = ['connect','accounts','claude','codex','codex','projects','memory','workspace']
    for(const [i,stage] of stages.entries()){
      if(res.destroyed) return
      if(stage==='claude'){
        const {accounts,sync,codexAuto,codexAutoEnabled}=state
        const rows=accounts.map(({id,kind,label,hidden,running})=>({id,kind,label,hidden,running}))
        res.write(JSON.stringify({stage:'shell',shell:{accounts:rows,sync,codexAuto,codexAutoEnabled}})+'\n')
      }
      res.write(JSON.stringify(stage==='codex'?{stage,done:i-3,total:2}:{stage})+'\n')
      await wait(145)
    }
    await current.promise
    if(!res.destroyed) res.end(JSON.stringify({state})+'\n')
  })
  return () => (gate=barrier())
}

async function run() {
  const {server,url,calls} = await start()
  let browser
  try {
    const delay = await delayedIndex(server,url)
    browser = await chromium.launch({channel:'msedge',headless:true,args:['--enable-unsafe-swiftshader']})
    const errors = []
    for(const scenario of ['index','skip','engine','reduce','background']){
      const page = await browser.newPage({viewport:{width:1280,height:800},locale:'zh-CN',
        reducedMotion:scenario==='reduce'?'reduce':'no-preference'})
      page.setDefaultTimeout(30000)
      const hold = ['index','skip'].includes(scenario)?delay():barrier()
      let starts = 0
      page.on('request',r=>{ if(r.url()===url+'/api' && r.postDataJSON().startup) starts++ })
      page.on('pageerror',e=>errors.push(e.message))
      page.on('console',m=>{
        if(m.type()==='error'||/Relay · (opening|vector view)/.test(m.text())) errors.push(m.text())
      })
      const home = ()=>page.locator('body:not(.starting) .mergeEntry').waitFor()
      const shot = n=>page.locator('body.starting #intro.ready[data-shot="'+n+'"]').waitFor()
      try {
        if(scenario==='index')await page.route('**/core.js*',async route=>{
          // Measure object transforms as they reach the renderer, including
          // the cold preflight, delayed index, cut and first interactive frame.
          const res=await route.fetch(),source=await res.text()
          const probe=`
    const rig=window.testRig??={poses:[],rendered:0,done:false}
    if(show&&!rig.done&&(p.plate||rig.poses.length)){
      const transform=o=>[...o.position.toArray(),...o.quaternion.toArray(),...o.scale.toArray()]
      rig.poses.push([!!p.plate,!!p.preflight,p.plate?.seconds??-1,JSON.stringify([
        camera.projectionMatrix.elements,transform(camera),transform(hero.holder),...hero.cards.map(transform)])])
      if(!p.plate)rig.done=true
    }
`
          await route.fulfill({response:res,body:source.replace('    if(p.plate){',probe+'    if(p.plate){')
            .replace('if(registered!==key){','if(registered!==key){rig.rendered++;')})
        })
        if(scenario==='background')await page.addInitScript(()=>{
          // Occluded Edge windows do not receive a first animation frame.
          // Simulate this through the visibility gate, not a different clock.
          Object.defineProperty(document,'hidden',{configurable:true,get:()=>true})
        })
        if(scenario==='engine') await page.route('**/engine.js', async route=>{
          await hold.promise
          await route.continue()
        })
        // Include samples before .ready, when startup.js and the renderer
        // take turns updating the meter during shader compilation.
        await page.addInitScript(()=>{
          window.samples = []
          window.handoff = []
          window.readings = []
          new MutationObserver(()=>{
            const rails=Array.from(document.querySelectorAll('#intro .inbound'))
            if(rails.length!==8)return
            const lit=rails.filter(n=>n.dataset.lit==='1')
            const offsets=rails.map(n=>[n.style.left,n.style.top,n.style.width,n.style.height,n.style.transform])
            readings.push([lit.length,JSON.stringify(offsets),rails.some(n=>n.getAnimations().length>0)])
          }).observe(document,{subtree:true,attributes:true,attributeFilter:['data-lit']})
          const surfaces=['.active','.rail','.module-tools','#nav','.brand','.tools','.footActions','.auto-status']
          const ctx=CanvasRenderingContext2D.prototype,fill=ctx.fillText
          ctx.fillText=function(text,x,y,...args){
            if(/^(PRISM|RELAY)$/.test(text)&&parseFloat(this.font.match(/[\d.]+px/)?.[0])>120)
              window.largeStamp=text
            return fill.call(this,text,x,y,...args)
          }
          function frame(ts) {
            const intro=document.getElementById('intro')
            const gauge=document.getElementById('startGauge')
            if(gauge&&document.body.classList.contains('starting')){
              samples.push({ts,shot:intro.dataset.shot,ready:intro.classList.contains('ready'),
                value:Number(gauge.getAttribute('aria-valuenow')),
                stamp:!!intro.querySelector('.launchmark'),prepared:document.querySelector('main').inert,
                label:Number(document.getElementById('bootValue').textContent)})
            }
            if(document.body?.classList.contains('printing')){
              const nav=document.querySelector('#nav')
              const ink=surfaces.filter(s=>document.querySelector(s)?.classList.contains('develop'))
              const locked=['header','main','footer'].every(s=>document.querySelector(s).inert)
              const registered=nav.getAnimations({subtree:true}).some(a=>a.animationName==='nav-arrive')
              const grain=Number(getComputedStyle(document.querySelector('.rail'),'::after').opacity)
              handoff.push({ts,ink,locked,registered,grain,shot:intro.dataset.shot})
            }
            requestAnimationFrame(frame)
          }
          requestAnimationFrame(frame)
        })
        await page.goto(url,{waitUntil:'commit'})
        if(scenario==='background'){
          await page.locator('#indexState',{hasText:'索引就绪'}).waitFor({state:'attached'})
          await wait(6410)
          assert.equal(await page.locator('body.starting').count(),1,'后台超时不应吞掉开场')
          assert.equal(await page.locator('#intro.ready').count(),0)
          await page.evaluate(()=>{
            delete document.hidden
            document.dispatchEvent(new Event('visibilitychange'))
          })
          await shot(0)
          await page.keyboard.press('Escape')
        }else if(scenario==='engine'){
          await page.locator('#indexState',{hasText:'索引就绪'}).waitFor()
          assert.equal(await page.locator('#intro .inbound').count(),8,'预热时必须同时展示八条入场轨道')
          await page.keyboard.press('Escape')
          await page.locator('body:not(.starting)').waitFor({state:'attached',timeout:3000})
        }else if(scenario==='skip'){
          await shot(0)
          await page.locator('.skipFilm').click()
          await page.locator('body:not(.starting) .bootStatus').waitFor()
        }else if(scenario==='index'){
          await shot(1)
          await page.locator('#indexState',{hasText:'加载工作区'}).waitFor()
          await page.waitForSelector('body.prefilling main[inert] .deck',{state:'attached'})
          await page.evaluate(()=>{window.shellNode=document.querySelector('main .deck')})
          await wait(1800)
          assert.equal(await page.locator('#intro').getAttribute('data-shot'),'1','等待数据应停留在校准方向镜头')
          assert.match(await page.locator('#reelTitle').innerText(),/校准方向/)
          assert.equal(await page.evaluate(()=>window.largeStamp),undefined)
          assert.ok(Number(await page.locator('#bootValue').textContent())<100)
        }
        hold.release()
        await home()
        assert.equal(await page.locator('#intro .inbound').count(),0,'入口轨道未释放')
        const samples = await page.evaluate(()=>window.samples)
        const cuts = await page.evaluate(()=>window.handoff)
        assert.equal(await page.locator('body.printing,header[inert],main[inert],footer[inert]').count(),0)
        if(scenario!=='index')assert.equal(cuts.length,0,'跳过开场不应播放印刷效果')
        const active = samples.filter(s=>s.ready)
        if(scenario==='index'){
          assert.ok(await page.evaluate(()=>window.shellNode===document.querySelector('main .deck')),'首屏没有复用账号预排版')
          for(const [i,s] of samples.entries()){
            assert.equal(s.value,s.label,'进度条和百分比不一致')
            assert.ok(s.value>=(samples[i-1]?.value??0)&&s.value<=100,'启动进度回退或越界')
          }
          assert.ok(active.some(s=>s.shot==='1'&&s.prepared),'延迟索引返回后应立即准备首屏')
          assert.equal(active.at(-1)?.value,100)
          assert.deepEqual([...new Set(active.map(s=>s.shot))],['0','1','2','3','4'])
          assert.ok(!active.some(f=>f.stamp),'独立大字镜头仍挡在卡片和中枢之间')
          assert.ok(cuts.length>0,'卡片落位前未接入真实界面')
          assert.ok(cuts.every(c=>c.shot==='4'&&c.locked),'开场结束前不应激活控件')
          assert.ok(cuts.some(c=>c.ink.length===8),'首屏缺少切入层 '+JSON.stringify(cuts[0]))
          assert.ok(cuts.some(c=>c.grain>.15),'卡片接入中枢时错帧印刷层没有在真实控件上显现')
          assert.ok(cuts.some(c=>c.registered),'当前页指示线没有随导航一起切入')
          await page.waitForFunction(()=>!document.querySelector('.develop'),null,{timeout:2400})
          assert.equal(await page.locator('#nav').evaluate(n=>getComputedStyle(n).clipPath),'none')
          const readings=await page.evaluate(()=>window.readings)
          assert.deepEqual([...new Set(readings.map(r=>r[0]))],[0,1,2,3,4,5,6,7,8],'图形准备进度应依次点亮八束线')
          assert.equal(new Set(readings.map(r=>r[1])).size,1,'预热时线束位置改变')
          assert.ok(!readings.some(r=>r[2]),'显卡准备结束前不得启动连续位移动画')
          await page.waitForFunction(()=>window.testRig?.done,null,{timeout:2800})
          const rig=await page.evaluate(()=>{
            const {poses,rendered}=window.testRig
            return {rendered,unique:new Set(poses.map(f=>f[3])).size,count:poses.length,
              start:poses[0][1],throughCut:poses.some(f=>f[2]>5.28),home:!poses.at(-1)[0]}
          })
          assert.ok(rig.start&&rig.count>8&&rig.throughCut&&rig.home,'开场观测不完整 '+JSON.stringify(rig))
          assert.equal(rig.unique,1,'定机位开场和首帧中枢的相机或卡片坐标发生变化')
          assert.ok(rig.rendered>=1&&rig.rendered<=2,'索引以外的多余绘制 '+JSON.stringify(rig))
          console.log('定机位检查',rig.count,'帧，构图种类',rig.unique,'，玻璃绘制',rig.rendered)
          const gaps=active.slice(1).map((s,i)=>s.ts-active[i].ts).sort((a,b)=>a-b)
          console.log('开场帧间隔 P95 / 最大值 (ms)',Math.round(gaps[Math.floor(gaps.length*.95)]),Math.round(gaps.at(-1)))
          await page.locator('.brand').click()
          await shot(1)
          await page.keyboard.press('Escape')
          await home()
          assert.equal(await page.locator('.develop,body.printing').count(),0)
        }else if(scenario==='reduce'||scenario==='engine'){
          assert.equal(active.length,0,'跳过后仍自动播放')
          if(scenario==='reduce'){
            await page.locator('.brand').click()
            assert.equal(await page.locator('body.starting').count(),0)
          }
        }
        await page.locator('[data-action=settings]').click()
        await page.locator('#dialog[open]').waitFor()
        await page.keyboard.press('Escape')
        assert.equal(starts,1,'应只请求一次启动索引')
        assert.deepEqual(errors,[])
        console.log('PASS',scenario)
      } finally {
        hold.release()
        await page.close()
      }
    }
    assert.deepEqual(calls,[],'开场测试只允许读取索引')
  } finally {
    await browser?.close()
    server.close()
  }
}
run().catch(error=>{console.error(error);process.exitCode=1})
