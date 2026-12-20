const assert=require('node:assert/strict')
const {start}=require('./preview.cjs')
const {chromium}=require('playwright')

async function run(){
  const {server,url,data,calls}=await start()
  let browser
  const errors=[]
  try{
    data.issues=['工作室 索引读取不完整 · 本地索引被占用',
      ...Array.from({length:24},(_,i)=>'有一条 Claude 记录暂不可读 · '+(30001234+i))]
    data.events=[{title:'项目核验',info:'工作室 · 光学实验室',time:data.stamp}]
    data.revision='first'
    browser=await chromium.launch({channel:'msedge',headless:true,args:['--enable-unsafe-swiftshader']})
    const p=await browser.newPage({viewport:{width:1190,height:680},locale:'zh-CN',reducedMotion:'reduce'})
    p.setDefaultTimeout(9000)
    p.on('pageerror',e=>errors.push(e.message))
    await p.addInitScript(()=>{
      const original=window.setInterval
      window.setInterval=(fn,ms,...args)=>{
        if(ms===3000){window.pollRelay=fn;return 0}
        return original(fn,ms,...args)
      }
    })
    let partial=0
    await p.route('**/api',async route=>{
      const req=route.request().postDataJSON()
      if(req.op==='state'&&req.ifRevision==='first'){
        partial++
        return route.fulfill({json:{partial:true,revision:'first',accounts:data.accounts,sync:true,
          codexAuto:data.codexAuto,codexAutoEnabled:true}})
      }
      return route.continue()
    })
    await p.goto(url)
    const press=action=>p.locator('[data-action="'+action+'"]').first().click()
    await p.waitForSelector('body:not(.starting,.priming) .channel')
    assert.equal(calls.filter(r=>r.op==='journal').length,0)
    for(const width of [1170,1050,920,800,795,506,375,360]){
      await p.setViewportSize({width,height:690})
      await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
      const boxes=await p.locator('header .brand,header .indexAlert,#nav,.tools').evaluateAll(es=>es.map(el=>{
        const b=el.getBoundingClientRect()
        const hit=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2)
        return [b.left,b.top,b.right,b.bottom,el.contains(hit)]
      }))
      const [brand,flag,nav,tools]=boxes
      assert.ok(flag[4]&&flag[0]>=brand[2]-1&&flag[2]<=tools[0]&&
        (width<800?flag[3]<=nav[1]+2:flag[2]<=nav[0]+1),JSON.stringify([width,boxes]))
    }
    await press('indexErrors')
    assert.match(await p.locator('.indexReasons summary').textContent(),/24 条 Claude 记录/)
    await p.locator('.indexReasons summary').click()
    assert.ok((await p.locator('.indexReasons pre').textContent()).includes('30001257'))
    data.issues=[]
    await press('retryIndex')
    await p.locator('dialog[open]').waitFor({state:'hidden'})
    assert.ok(await p.locator('.indexAlert').isHidden())
    await p.setViewportSize({width:1190,height:690})
    data.accounts[0].label='设计前台'
    await p.evaluate(()=>window.pollRelay())
    assert.equal(partial,1)
    assert.ok((await p.locator('.channels').innerText()).includes('设计前台'))
    assert.equal(await p.locator('.autoPair [data-action=auto]').getAttribute('aria-checked'),'true')
    await press('settings')
    await press('journal')
    await p.waitForSelector('.logrow')
    assert.ok((await p.locator('.logrow').innerText()).includes('项目核验'))
    await p.keyboard.press('Escape')
    await p.locator('#nav [data-id=sessions]').click()
    await p.waitForSelector('.branchNode')
    assert.equal(await p.locator('.branchNode').count(),data.chats.length)
    await p.locator('#nav [data-id=memory]').click()
    assert.equal(await p.locator('.docCount').textContent(),data.notes.length+' 份文档')
    assert.deepEqual(errors,[])
    console.log('PASS · condensed diagnostic · 8 widths · retry · on-demand log · partial poll keeps history')
  }finally{
    await browser?.close()
    server.close()
  }
}
run().catch(e=>{console.error(e);process.exitCode=1})
