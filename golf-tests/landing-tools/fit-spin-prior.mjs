// Fit the log-linear spin prior (radarSpinPrior in landing.js) on the TRAIN split: log(spin) ~ speed + launch angle.
import { loadShots, isTest } from '../landing-score.mjs';
const sh=(await loadShots());
const feat=s=>{const vh=Math.hypot(s.launch_vx,s.launch_vy),v=Math.hypot(vh,s.launch_vz),vla=Math.atan2(s.launch_vz,vh)*180/Math.PI;return [1,v/50,vla/20]};
const tr=sh.filter(s=>!isTest(s.track_id)),te=sh.filter(s=>isTest(s.track_id));
// least squares on log spin
const X=tr.map(feat),y=tr.map(s=>Math.log(s.launch_spin_rate));const k=3;
const A=Array.from({length:k},()=>Array(k).fill(0)),b=Array(k).fill(0);
X.forEach((x,i)=>{for(let a=0;a<k;a++){b[a]+=x[a]*y[i];for(let c=0;c<k;c++)A[a][c]+=x[a]*x[c];}});
// solve
for(let i=0;i<k;i++){for(let j=i+1;j<k;j++){const f=A[j][i]/A[i][i];for(let c=0;c<k;c++)A[j][c]-=f*A[i][c];b[j]-=f*b[i];}}
const w=Array(k);for(let i=k-1;i>=0;i--){let s=b[i];for(let c=i+1;c<k;c++)s-=A[i][c]*w[c];w[i]=s/A[i][i];}
console.log('w',w.map(v=>+v.toFixed(4)));
const pr=s=>Math.exp(feat(s).reduce((a,x,i)=>a+x*w[i],0));
const err=set=>{const e=set.map(s=>Math.log(pr(s)/s.launch_spin_rate));const m=Math.sqrt(e.reduce((a,x)=>a+x*x,0)/e.length);return m};
console.log('log-rmse train',err(tr).toFixed(3)); // test split deliberately not reported: judges score it
const base=s=>Math.max(800, Math.min(12000, 6500 * Math.pow(Math.hypot(s.launch_vx,s.launch_vy,s.launch_vz) / 50, -0.9)));
const e0=tr.map(s=>Math.log(base(s)/s.launch_spin_rate));console.log('old prior log-rmse train',Math.sqrt(e0.reduce((a,x)=>a+x*x,0)/e0.length).toFixed(3));
