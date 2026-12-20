// Real time is in seconds. Material and rig keys are independent of playback fps.
export const gate=1.56,duration=5.72
export const sat=v=>Math.min(1,Math.max(0,v))
export const lerp=(a,b,t)=>a+(b-a)*t
export function curve(a,b,t){
  const x=sat((t-a)/(b-a))
  return x*x*x*(x*(x*6-15)+10)
}
export function release(a,b,t){
  return 1-(1-sat((t-a)/(b-a)))**4
}
// Collapse and framing overlap. There is no separate title-card stop.
const keys=[[0,0],[.67,1.82],[1.23,3.23],[1.6,3.81],[2.14,4.33],
 [3.27,5.65],[4.12,6.94],[4.73,7.87],[4.907,8.045],[5.315,8.87],[5.528,9.66],[duration,10.8]]
// Tangents in rig units per second. Use a weighted harmonic mean so a
// change of tempo never steps the position, the speed, or the scan direction.
const slopes=keys.slice(1).map(([x,y],i)=>(y-keys[i][1])/(x-keys[i][0]))
const tangent=keys.map((_,i)=>i===0?slopes[0]:i===slopes.length?slopes.at(-1):2/(1/slopes[i-1]+1/slopes[i]))
function timecode(s){
  for(let j=1;j<keys.length;j++){
    const [a,b]=keys[j-1],[c,d]=keys[j]
    if(s>c)continue
    const u=sat((s-a)/(c-a))
    return lerp(b,d,u*u*(3-2*u))+(c-a)*u*(1-u)*((1-u)*tangent[j-1]-u*tangent[j])
  }
  return 10.8
}
// Two guided rays travel from the mark to the inclined first scan line.
// The analytic glints and the ruled edge share exactly the same coordinates.
function pilotRays(s){
  if(s<1.859||s>2.435)return []
  const power=curve(1.859,2.012,s)*(1-curve(2.216,2.435,s))
  return [-1,1].map(i=>{
    const u=curve(i<0?1.894:1.944,i<0?2.25:2.238,s)
    const top=i<0?1.921:1.747
    const shoulder=i<0?.414:.083
    const bar=sat(u/shoulder)
    const X=lerp(1.076,i*1.297,bar)
    const Y=u<shoulder?lerp(1.971,top,bar):lerp(top,i>0?-1.902:-1.575,(u-shoulder)/(1-shoulder))
    return {X,Y,Z:.401,top,bar,power}
  })
}
// Exposure is proportional to distance. A nearly constant scan velocity
// between eased shoulders avoids a stalled head and an unreadable centre.
function feed(s){
  const u=sat((s-2.046)/1.487),a=.145
  if(u<a)return u*u/(2*a*(1-a))
  if(u>1-a)return 1-(1-u)**2/(2*a*(1-a))
  return (u-a*.5)/(1-a)
}
export function cues(seconds){
  const t=timecode(seconds)
  const draw=release(-.01,1.99,t)
  const outline=curve(1.56,2.84,t)
  const metal=curve(2.28,3.34,t)
  // The assembled mark travels to the laser's optical origin.
  const split=curve(1.688,2.185,seconds)
  const emitter=[2.14*split,.92*split,.931*split+.166*Math.sin(split*Math.PI)]
  const optical=curve(.832,1.36,seconds)*(1-curve(1.798,2.273,seconds))
  const frame=curve(.04,.46,seconds)*(1-curve(2.36,3.63,seconds))
  const write=feed(seconds)
  const engrave=curve(5.665,6.379,t)
  const burst=.84*curve(4.09,4.618,seconds)+.16*curve(4.16,4.81,seconds)
  const seal=curve(8.03,8.94,t)
  const align=curve(8.814,9.18,t)
  const land=curve(4.966,duration-.006,seconds)
  const shot=t<1.82?0:t<4.33?1:t<5.65?2:t<6.94?3:t<8.87?4:5
  const chapter=shot===4&&t>=8.08?5:shot===5?6:shot
  const built=.13*draw+.055*outline+.106*metal+.05*split+.012*curve(1.893,2.269,seconds)+.249*write+
    .115*engrave+.11*burst+.148*seal+.025*align
  return {seconds,pilots:pilotRays(seconds),optical,emitter,frame,t,chapter,shot,draw,outline,metal,split,write,engrave,burst,seal,land,built}
}

// The studio tool above still uses the original ORBIT camera. The live
// opening has one locked view, one set of fiducials and five graphic beats.
export const cut=5.265
export function fixed(s){
  const chapter=s<.68?0:s<1.873?1:s<3.258?2:s<cut?3:4
  const gather=curve(0,.654,s)
  const datum=curve(.56,1.58,s)
  const engrave=curve(1.78,3.37,s)
  const fill=curve(2.63,4.26,s)
  const lock=curve(3.62,4.89,s)
  const settled=curve(4.39,4.879,s)
  const strike=curve(5.121,5.207,s)
  const built=.12*gather+.184*datum+.287*engrave+.269*fill+.14*lock
  return {seconds:s,t:s,chapter,gather,datum,engrave,fill,lock,settled,strike,built}
}
