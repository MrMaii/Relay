// Simulate missing accounts and a lost GPU without touching a real profile.
const assert=require('node:assert/strict')
const {chromium}=require('playwright')
const {start}=require('./preview.cjs')
async function run(){
  const {server,url,data,calls}=await start()
  const errors=[]
  let browser
  try{
    browser=await chromium.launch({channel:'msedge',headless:true,args:['--enable-unsafe-swiftshader']})
    const dom=async motion=>{
      const p=await browser.newPage({viewport:{width:1280,height:800},locale:'zh-CN',reducedMotion:motion?'no-preference':'reduce'})
      p.setDefaultTimeout(4500)
      p.on('pageerror',e=>errors.push(e.message))
      return p
    }
    const check=(ok,why)=>{if(!ok)errors.push(why)}
    const shown=async(p,selector,timeout=3500)=>p.locator(selector).first().waitFor({state:'visible',timeout}).then(()=>true,()=>false)
    const fallback=await dom(false)
    await fallback.addInitScript(()=>{
      const original=HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext=function(type,...a){
        return type.startsWith('webgl')?null:original.call(this,type,...a)
      }
    })
    await fallback.goto(url)
    await fallback.locator('.flat .mergeEntry').waitFor()
    await fallback.locator('.flat .fallback').waitFor()
    await fallback.locator('.channel[data-id=draft]').click()
    check((await fallback.locator('.fallback .glyph').getAttribute('src')).includes('claude'),'备用卡片停留在上一个账号平台')
    await fallback.locator('[data-action=expand]').click()
    await fallback.locator('.pin[data-id=memory]').click()
    check(await shown(fallback,'.flat .artifactSlot .ico'),'无 WebGL 时记忆库缺少分类图标')
    await fallback.close()
    const p=await dom(false)
    await p.goto(url)
    await p.locator('.mergeEntry').waitFor()
    await p.locator('body:not(.priming) #scene').waitFor()
    await p.waitForFunction(()=>document.querySelector('#scene')?.getContext('webgl2')?.getExtension('WEBGL_lose_context')!=null)
    await p.evaluate(()=>{
      const canvas=document.querySelector('#scene')
      window.channel=canvas.getContext('webgl2').getExtension('WEBGL_lose_context')
      window.channel.loseContext()
    })
    check(await shown(p,'.flat .fallback',1100),'显卡上下文失效后卡片消失')
    await p.locator('.channel[data-id=draft]').click()
    check(await p.locator('.active h1').textContent().then(s=>s.includes('Claude')),'备用模式无法切换账号')
    await p.evaluate(()=>window.channel.restoreContext())
    check(await shown(p,'body:not(.flat,.priming) #scene',5200),'显卡恢复后未恢复立体卡片')
    await p.locator('#nav [data-id=memory]').click()
    await p.locator('.specimen').first().click()
    await p.locator('.vaultPath').waitFor()
    await p.close()
    for(const allHidden of [true,false]){
      const x=await dom(true)
      if(allHidden)for(const a of data.accounts)a.hidden=true
      else data.accounts=[]
      data.chats=[];data.notes=[];data.workspaces={};data.projects={}
      await x.goto(url)
      const through=await shown(x,'body:not(.starting) .startHere',6200)
      check(through,'空账号一直停留在开场 · '+(allHidden?'全部隐藏':'未配置'))
      if(!through)await x.keyboard.press('Escape')
      await x.locator('.startHere [data-action=add]').click()
      await x.locator('#edit').waitFor()
      await x.keyboard.press('Escape')
      await x.locator('.brand').click()
      await x.waitForTimeout(180)
      check(!await x.locator('body.starting').count(),'无账号时手动重播无法结束')
      await x.close()
    }
    assert.deepEqual(calls,[])
    assert.deepEqual(errors,[])
    console.log('PASS · 备用卡片 · 显卡失效与恢复 · 账号全部隐藏 · 未配置')
  }finally{await browser?.close();server.close()}
}
run().catch(error=>{console.error(error);process.exitCode=1})
