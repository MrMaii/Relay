// Exercise the data selection, the on-screen label and the ink actually sent
// to the WebGL card. The mock handles all reads, including openCurrent.
const assert=require('node:assert/strict')
const {chromium}=require('playwright')
const {start}=require('./preview.cjs')
async function run(){
  const {server,url,data,calls}=await start()
  const errors=[]
  let browser
  try{
    // A workspace with an additional folder but no thread yet.
    data.workspaces.light.roots.push('DEMO\\assets\\')
    data.projects.extra={id:'extra',name:'素材',path:'demo/assets',updated:data.stamp-40,notes:1,count:0}
    data.notes.push({...data.notes[2],id:'logos',name:'logo.md',kind:'claude',path:'demo/assets/logo.md',project:'extra'})
    data.notes.push({...data.notes[2],id:'agent',name:'AGENTS.md',category:'agents',path:'demo/assets/AGENTS.md',project:'extra'})
    browser=await chromium.launch({channel:'msedge',headless:true,args:['--enable-unsafe-swiftshader']})
    const p=await browser.newPage({viewport:{width:1180,height:765},locale:'zh-CN',reducedMotion:'reduce'})
    p.on('pageerror',e=>errors.push(e.message))
    p.setDefaultTimeout(8000)
    await p.addInitScript(()=>{
      const ctx=CanvasRenderingContext2D.prototype,fill=ctx.fillText
      ctx.fillText=function(text,x,y,...args){
        if(/^(PRISM|RELAY)$/.test(text)&&parseFloat(this.font.match(/[\d.]+px/)?.[0])>120)window.referenceText=text
        if(y===419&&/^\d{3,}$/.test(text))window.cardNumber=text
        return fill.call(this,text,x,y,...args)
      }
    })
    await p.goto(url)
    await p.waitForSelector('body:not(.starting,.priming) .channel')
    const click=(a,id)=>p.locator('[data-action="'+a+'"]'+(id?'[data-id="'+id+'"]':'')).first().click()
    const escape=()=>p.keyboard.press('Escape')
    const scope=p.locator('#scope')
    const total=()=>p.locator('.docCount').textContent()
    const selected=()=>p.locator('.shelf').getAttribute('data-id')
    await click('nav','memory')
    const curves=nodes=>nodes.length>0&&nodes.every(el=>/[CQ]/.test(el.getAttribute('d')))
    const galleryCurves=await p.locator('.branchRail path').evaluateAll(curves)
    await click('allDocs')
    await click('docNext')
    const ink=async text=>{
      assert.equal(await selected(),'n1')
      assert.equal(await p.locator('.position strong').innerText(),text)
      await p.waitForFunction(expected=>window.cardNumber===expected,text)
    }
    await ink('002')
    await p.evaluate(()=>{window.openShelf=document.querySelector('.shelf')})
    await p.locator('#query').fill('采样')
    await ink('001')
    assert.ok(await p.evaluate(()=>window.openShelf===document.querySelector('.shelf')))
    await escape()
    await ink('002')
    await p.locator('#query').fill('未找到的词')
    assert.equal(await total(),'0 份文档')
    await escape()
    await ink('002')
    await p.locator('.fileFoot [data-action=openCurrent]').click()
    await p.waitForSelector('.readable')
    assert.equal(calls.at(-1).id,'n1')
    await escape()
    await scope.selectOption('global')
    await click('filter','claude')
    assert.equal(await scope.inputValue(),'global')
    assert.equal(await total(),'1 份文档')
    await scope.selectOption('light')
    assert.equal(await selected(),'logos')
    await click('filter','codex')
    assert.equal(await scope.inputValue(),'light')
    assert.equal(await total(),'4 份文档')
    await click('nav','sessions')
    await click('project','light')
    assert.equal(await p.locator('[data-action=memProject]').innerText(),'5 份记忆')
    await click('memProject','light')
    assert.equal(await scope.inputValue(),'light')
    assert.equal(await total(),'5 份文档')
    await click('filter','codex')
    assert.equal(await scope.inputValue(),'light')
    assert.equal(await total(),'4 份文档')
    await scope.selectOption('extra')
    assert.equal(await total(),'1 份文档')
    await scope.selectOption('')
    await click('filter','all')
    await click('category','project')
    assert.equal(await p.locator('.dirRow .dirSymbol .vendorMark').count(),3)
    await p.waitForSelector('.dirLinks path[d]',{state:'attached'})
    const folderCurves=await p.locator('.dirLinks path').evaluateAll(curves)
    const study=await p.evaluate(()=>window.referenceText||null)
    assert.deepEqual({galleryCurves,folderCurves,study},{galleryCurves:true,folderCurves:true,study:null})
    assert.deepEqual(errors,[])
    console.log('PASS · workspace roots · scoped providers · shelf label · empty search return · open by note id')
  }finally{
    await browser?.close()
    server.close()
  }
}
run().catch(e=>{console.error(e);process.exitCode=1})
