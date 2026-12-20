const {start}=require('./preview.cjs')
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
async function run(){
  const {server,url,data}=await start()
  let browser
  const ops=[],errors=[]
  try{
    data.accounts[1].running=false
    browser=await chromium.launch({channel:'msedge',headless:true,args:['--enable-unsafe-swiftshader']})
    const p=await browser.newPage({viewport:{width:1050,height:670},locale:'zh-CN',reducedMotion:'reduce'})
    p.setDefaultTimeout(4200)
    p.on('pageerror',e=>errors.push(e.message))
    await p.route('**/api',async route=>{
      const r=route.request().postDataJSON()
      const send=body=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)})
      if(!r.op.startsWith('project'))return route.continue()
      ops.push(r)
      const restore=r.restoreUndone===true
      if(r.op==='projectPreview')return send({
        token:'t'+ops.length,accounts:data.accounts.slice(0,2),recoverable:2,previewOnly:false,warnings:[],
        projects:[{id:'safe',name:'未修改的副本',roots:['demo/a'],threads:2,issues:restore?[]:['由 Relay 撤销'],create:restore?1:0,restore:restore?2:0,copy:0,attach:0},
          {id:'keep',name:'手动归档',roots:['demo/b'],threads:1,issues:['目标已归档'],create:0,attach:0,copy:0}]})
      if(r.op==='projectBegin')return send({total:1})
      if(r.op==='projectStep')return send({done:0,extras:1,restored:2,errors:[],
        reports:[{name:'未修改的副本',account:'开发组',expected:2,verified:2,desktop:true,ok:true}]})
      throw Error(r.op)
    })
    const action=op=>p.locator('[data-action="'+op+'"]').first()
    const click=op=>action(op).click()
    const box=id=>p.locator('#unionList [value="'+id+'"]')
    await p.goto(url)
    await click('cxProjectRoute')
    await box('safe').waitFor()
    assert.ok(await box('safe').isDisabled())
    const input=p.locator('#restoreUndone')
    assert.equal(await input.count(),1)
    assert.ok(!await input.isChecked())
    await input.check()
    await p.waitForSelector('#unionList [value=safe]:enabled')
    assert.ok(!await box('safe').isChecked())
    await box('safe').check()
    assert.ok(await box('keep').isDisabled())
    await click('unionReview')
    assert.ok((await p.locator('dialog').innerText()).includes('恢复 2 条'))
    await click('unionBack')
    assert.ok(await input.isChecked()&&await box('safe').isChecked())
    await input.uncheck()
    await p.waitForSelector('#unionList [value=safe]:disabled')
    assert.ok(await action('unionReview').isDisabled())
    assert.ok(!ops.some(x=>x.op==='projectBegin'))
    await input.check()
    await p.waitForSelector('#unionList [value=safe]:enabled')
    await box('safe').check()
    await click('unionReview')
    await click('unionRun')
    await p.locator('dialog .receipt',{hasText:'2/2'}).waitFor()
    assert.ok((await p.locator('dialog .receipt').innerText()).includes('恢复 2 条'))
    assert.deepEqual(ops.filter(x=>x.op==='projectBegin').map(x=>[x.restoreUndone,x.selected]),[[true,['safe']]])
    await p.keyboard.press('Escape')
    await click('cxProjectRoute')
    await box('safe').waitFor()
    assert.ok(!await input.isChecked())
    assert.ok(ops.at(-1).restoreUndone!==true)
    assert.deepEqual(errors,[])
    console.log('PASS · 恢复默认关闭 · 单独确认 · 手动归档不可选 · 取消与再次进入')
  }finally{await browser?.close();server.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
