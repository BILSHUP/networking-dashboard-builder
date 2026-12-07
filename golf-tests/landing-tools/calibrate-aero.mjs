// Calibrate aero on TRAIN: radar launch velocity + radar spin; loss on checkpoints (dist,z), apex, carry, hang.
import { loadShots, isTest } from '../landing-score.mjs';
import { simulate, AERO } from '../../public/golf/js/physics.js';
import { nelderMead } from '../../public/golf/js/fit.js';
// Usage: node golf-tests/landing-tools/calibrate-aero.mjs [rho=1.17]
const rho = Number(process.argv[2]||1.17);
const split='train'; // tuning never touches the held-out test split
const shots=(await loadShots()).filter(s=>(split==='test')===isTest(s.track_id));
const prep=shots.map(s=>{const vh=Math.hypot(s.launch_vx,s.launch_vy);const v=Math.hypot(vh,s.launch_vz);
 const d=(x,y)=>Math.hypot(x-s.launch_x,y-s.launch_y);
 const cps=[1,2,3,4].map(k=>({t:s[`cp${k}_t`],d:d(s[`cp${k}_x`],s[`cp${k}_y`]),z:s[`cp${k}_z`]-s.landing_z}));
 return {L:{ballSpeed:v,vla:Math.atan2(s.launch_vz,vh)*180/Math.PI,hla:0,spin:s.launch_spin_rate,spinAxis:0},z0:s.launch_z-s.landing_z,cps,carry:d(s.landing_x,s.landing_y),apex:s.apex_z-s.landing_z,hang:s.landing_t}});
const keys=['cd0','cd1','cdv','cl1','cl2','clMax','spinDecay'];
export function evalA(a,report){let e=0,ce=0,ae=0,he=0,cb=0,pe=0;const dt=0.01;for(const p of prep){const r=simulate(p.L,{z0:p.z0,rho},{dt,aero:a});
 for(const c of p.cps){const i=Math.min(r.pts.length-1,Math.round(c.t/dt)),q=r.pts[i];const dd=Math.hypot(q.x,q.y)-c.d,dz=q.z-c.z;e+=4*(dd*dd+dz*dz);pe+=Math.hypot(dd,dz)/4;}
 const dc=r.carry-p.carry,da=r.apex-p.apex,dh=r.hang-p.hang;e+=dc*dc+4*da*da+25*dh*dh;ce+=Math.abs(dc);cb+=dc;ae+=Math.abs(da);he+=Math.abs(dh);}
 const n=prep.length;if(report)console.log(`carry MAE ${(ce/n).toFixed(2)} bias ${(cb/n).toFixed(2)} apex MAE ${(ae/n).toFixed(2)} hang MAE ${(he/n).toFixed(2)} cp err ${(pe/n).toFixed(2)}`);return e/n;}
evalA(AERO,true);
if(process.argv[3]){const A=JSON.parse(process.argv[3]);evalA(A,true);process.exit(0);}
const x0=keys.map(k=>AERO[k]);
const toA=x=>{const a={};keys.forEach((k,i)=>a[k]=x[i]);return a};
const f=x=>{const a=toA(x);if(a.cd0<0.05||a.clMax<0.1||a.spinDecay<20||a.spinDecay>30||a.cdv<0||a.cd1<0||a.clMax>0.5)return 1e9;return evalA(a)};
let r=nelderMead(f,x0,[0.02,0.02,0.1,0.3,0.3,0.05,5],{maxIter:800});
r=nelderMead(f,r.x,[0.01,0.01,0.05,0.1,0.1,0.02,2],{maxIter:800});
const A=toA(r.x);console.log(JSON.stringify(Object.fromEntries(Object.entries(A).map(([k,v])=>[k,+v.toFixed(4)]))));evalA(A,true);
