// 岩王契约 · 尘世闲游 — papercraft 2D harness 上的纸艺剧情路线
// 用户自己生成的纸艺角色图作为"透明艺术层压卡"画进 P2 卡片，harness 负责切边/投影/折叠/景深。
import * as P2 from 'papercraft/lib/paperkit-2d.js';
import * as EX from 'papercraft/lib/countryside.js?v=20261209y';   // 这个文件也要版本号，否则改了树冠画法浏览器不认
import { createHarness2D } from './harness-2d.js?v=20261209E';   // 版本号必须跟着改，否则浏览器用缓存的旧 harness（改了半天看不到效果）

// ---- 0. 计步器：开机这一下到底花在哪一段，得能读出来（?stats 打印） -----------------
// 手机上一块米色静止半分钟，就是因为这条流水线是纯同步的：浏览器连"正在剪纸"都来不及画。
// 先记每一步的耗时，再决定在哪几刀之间把控制权交还出去（breathe）。
const T0 = performance.now();
const STEPS = [];
const mark = (name) => { STEPS.push([name, Math.round(performance.now() - T0)]); };
window.__steps = STEPS;
const BOOT = document.getElementById('boot');
const bootMsg = (m) => { const b = BOOT && BOOT.querySelector('b'); if (b) b.textContent = m; };
// 把这一帧交给浏览器：requestAnimationFrame 等下一帧，setTimeout 再让一轮消息循环，
// 两段都做完才说明浏览器真的有机会重绘（只 await rAF 的话，样式更新仍可能被同一个任务吃掉）。
// 例外：标签页在后台（最小化、被别的窗口盖住、ctrl+点开的新标签）时浏览器会把 rAF 完全掐掉，
// 幕布会一直挂在"正在剪纸"上不动。看不见的时候重绘本来也没意义，用定时器让出主线程就够，
// 剪纸照样往下走，人切回来时已经是能玩的状态。
const breathe = () => new Promise((r) => {
  if (document.visibilityState === 'hidden') { setTimeout(r, 0); return; }
  requestAnimationFrame(() => setTimeout(r, 0));
});

// ---- 0b. 先等用户纸艺素材加载完，否则 printCard 时图片还没解码 -------------------
const IMG = {};
// 直接用用户自己抠好的 PNG。唯一的处理是 bleed_assets.py：不动 alpha、不动轮廓，
// 只把透明像素的 RGB 染成邻近的纸色 —— 否则浏览器缩小这张图时会把透明区残留的
// 白色插值进边缘，变成那圈"白边"。
// WebP：同样一张卡，PNG 3.6 MB、WebP 0.42 MB（合成到纸色后逐像素平均差 1/255，肉眼无差）。
// 手机上 4G 打开就省掉三四秒的下载。老浏览器不支持时 onerror 回落到同名 .png。
const ASSETS = { zhongli:'zhongli-card.webp', hutao:'hutao-card.webp', tiantiezui:'tiantiezui-card.webp',
  yede:'yede-card.webp', hilichurl:'hilichurl-card.webp', venti:'venti-card.webp' };
// 版本号破浏览器缓存：素材/代码替换后 URL 变化，强制重新加载（否则用户看到旧图）
const ASSET_VER = '20261209w';   // 换素材必须换版本，否则浏览器还用旧图
await Promise.all(Object.entries(ASSETS).map(([k,f]) => new Promise(res=>{
  const im=new Image();
  im.onload=()=>{ IMG[k]=im; res(); };
  im.onerror=()=>{ if(!im.dataset.fb){ im.dataset.fb='1'; im.src='./assets/'+f.replace('.webp','.png')+'?v='+ASSET_VER; }
                   else { console.error('asset fail',f); res(); } };
  im.src='./assets/'+f+'?v='+ASSET_VER;
})));
mark('assets');
// ?prof：拿每一张卡的印刷耗时（纸片尺寸 + 毫秒），用来找"哪一类纸片最贵"
if (new URLSearchParams(location.search).has('prof')) { const log=[]; P2.onPrint((ms,w,h)=>log.push([Math.round(ms*10)/10,w,h])); window.__prints=log; }

// ---- 1. 本世界配色（奶油纸底 + 青绿溪流 + 秋色树冠 + 陶土屋顶，取自参考图的纸艺乡村） ------
const C = {
  ground:'#e2d3b3', wash:'#cfbd99', washWarm:'#f0e4c8', path:'#f7eed6', pathWarm:'#efe0bc', pathGold:'#b78e4b',
  water:'#5e9c93', waterDeep:'#497f7c', waterLight:'#8fc4b4', bank:'#f0e3c4',
  pine:'#5d7d4f', pineDeep:'#3f5c39', olive:'#8a9a4e', gold:'#dfa94a', autumn:'#d0782f', autumnDeep:'#a9482a',
  stone:'#c6b394', stoneDeep:'#9b8461', earth:'#c19a6b', grass:'#8fa05a',
  wood:'#8b5a3c', roof:'#b8553a', roofDeep:'#8d3f2c', lantern:'#ffcf83',
  shadow:'#7a4a28', kraft:'#e8dcc4', ink:'#3a2a1c',
};
// 横屏 16:9 画框（across = 画面宽度折合多少个世界单位，决定主角占画面的比例）。
// band/ramp/maxBlur 是景深三明治——上下两端糊开、中间一条清楚，就是参考图那种"桌面微缩模型"的观感。
// 光位可以用 ?light=x,y,z 调（评审用）。影子的长度和方向几乎全由它决定：
// 俯角越大影子越短、越藏到物件背后，整个画面就越"平"。想让纸片立起来，要的是 50~60°
// 侧上方、并稍微朝向镜头的光 —— 影子才会长长地铺在物件旁边的空地上。
const QS = new URLSearchParams(location.search);
const LIGHT = (QS.get('light') || '-0.55,1.05,-0.52').split(',').map(Number);
// 景深与印刷密度都能从 URL 覆盖，方便并排对比（?maxblur=1.2&band=0.8&qmax=96）
// 默认值说明：maxBlur 3.4 + qMax 48 那版在 1280 窗口下树冠就糊成一片，高分屏（DPR 2）更糟 ——
// 一边是每张卡烘焙 4.5 px 的景深模糊，一边是贴图密度（64 px/单位）追不上屏幕（102 px/单位）。
// 现在模糊收到 1.2（仍留一点微缩景深），贴图上限提到 96，并把焦带放宽到 0.8：整片林子清楚，只有画面最上下缘略软。
const NUM = (k, d) => { const v = parseFloat(QS.get(k)); return Number.isFinite(v) ? v : d; };

// ---- 触屏：手机/iPad 上画框小、算力也小 ------------------------------------------
// 印刷密度 Q 本来就会按"短边/1080"缩，手机上只剩 0.6~0.7 倍；这里再把上限从 96 压到 64，
// 一棵 4.5 单位的树约 290 px 贴图（机器上是 430 px）。手机屏小，看着照样清楚，内存和首帧都轻一半。
// 景深同理放松到 1.5：屏幕小到看不出那点模糊，却要为它每帧多刷一遍 filter。
const COARSE = matchMedia('(pointer:coarse)').matches;
const MOBILE = QS.has('mobile') || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
            || (COARSE && Math.min(innerWidth, innerHeight) < 900);
const TOUCHUI = MOBILE || QS.has('touch');       // ?mobile 强制手机档（降画质 + 出按钮），桌面上也能预览
const PAD = document.getElementById('pad');
const H = createHarness2D({
  ground:C.ground, shadow:C.shadow, kraft:C.kraft,
  view:{ pitch:40, dist:34, across:25,
    band:NUM('band', MOBILE ? 0.78 : 0.8), ramp:NUM('ramp', 0.5),
    maxBlur:NUM('maxblur', MOBILE ? 1.5 : 1.2), qMax:NUM('qmax', MOBILE ? 64 : 96) },
  light:LIGHT,
  grade:'saturate(1.2) contrast(1.1)',
  play:true,
  walk:{ step:0.9, radius:0.45, speed:3.4 },
  subject:[0,4],
  open:false,          // 开场是一叠合着的纸：点击之后才逐张立起来（由本文件 openWorld 驱动）
});
const { g, proj, L } = H, D = P2.draw2;
mark('harness');

// ---- 2. 引路曲线：一条弯曲小路，z 从 +10 走到 -42 --------------------------------
const pathX = (z) => 2.2 + z*0.22 + Math.sin(z*0.17)*2.6 + Math.sin(z*0.29+1.3)*1.7;
// 伴行溪流：跟着路走、又不停左右摆，才能在竖屏里时隐时现（参考图里那条青绿河）
const riverX = (z) => pathX(z) + 8.6 + Math.sin(z*0.19+0.7)*1.6 + Math.sin(z*0.41)*0.6;
const Z_START = 6, Z_END = -42;
const HERO_AT = [pathX(Z_START), Z_START];
const PATH_W = 1.15;                     // 路面半宽（收窄一点，别抢画面）
const farFromPath = (sx,sz,min=7) => Math.abs(sx-pathX(sz))>=min;

// 地面：奶油纸底 + 水彩洗 + 田垄 + 溪流 + 土黄引路带 + 路边草丛碎石
H.printGround(({ x, W, GQ, X, Z, GZ0, GZ1, rnd, washes, ribbon, drifts }) => {
  washes([C.wash, C.washWarm, C.washWarm, '#d3c3a2', C.washWarm]);
  // 田垄：路侧几片浅黄的地块，斜向条纹（参考图远处的黄田）
  for (let i=0;i<9;i++) {
    const fz=GZ0+(i+0.45)*(GZ1-GZ0)/9+(rnd()-0.5)*3, side=rnd()<0.62?-1:1;
    const fx=pathX(fz)+side*(7.5+rnd()*7), fw=3.2+rnd()*3.6, fh=2.2+rnd()*2.4;
    if (Math.abs(fx-riverX(fz))<6) continue;
    x.save(); x.beginPath();
    x.ellipse(X(fx),Z(fz),fw*GQ,fh*GQ,(rnd()-0.5)*0.5,0,7); x.clip();
    x.fillStyle=P2.rgba(rnd()<0.5?'#e7cf94':'#dcc286',0.3);   // 0.5 时在 1x 下就是一块发白的雾 x.fillRect(X(fx)-fw*GQ,Z(fz)-fh*GQ,fw*2*GQ,fh*2*GQ);
    x.strokeStyle=P2.rgba('#a98b4c',0.3); x.lineWidth=Math.max(1,0.05*GQ);
    for (let k=-6;k<=6;k++){ x.beginPath();
      x.moveTo(X(fx)-fw*GQ,Z(fz)+k*fh*GQ*0.22); x.lineTo(X(fx)+fw*GQ,Z(fz)+k*fh*GQ*0.22-fh*GQ*0.5); x.stroke(); }
    x.restore();
  }
  // 溪流：奶油河岸 + 深水 + 浅滩三层纸带，再补一层水纹
  // 采样步长决定河岸的锯齿：0.16 个单位在 1x 下是七八个像素一段的台阶，收到 0.06 才顺
  // 水面必须是实心的：原来用 0.9 透明度，底下的水彩洗（大块浅色斑）透上来，
  // 河心就总有一块一块发白的云影。纸带是不透光的纸，岸线那层留 0.6 才自然。
  for (let k=0;k<3;k++) ribbon(riverX, 5.4-k*1.4, P2.rgba(k===0?C.bank:(k===1?C.waterLight:C.water), k===0?0.6:1), 0.06);
  // 河不该是"印在纸上的一条蓝带"，而是纸面被切开的一道槽。缺的正是这套明暗：
  //   ① 紧贴水面外侧的岸脚压一道深色 —— 槽壁挡住光之后落进水里的影子；
  //   ② 受光那一侧（右侧）的槽壁只压很浅一道，水面靠这一侧才显得"抬起"。
  // 深度全靠这两道暗边，不画浅色纸芯 —— 任何绕河一圈的亮边都会立刻变成贴纸白边。
  ribbon((z)=>riverX(z)-2.30, 0.80, P2.rgba(C.waterDeep, 0.46), 0.02);   // 背光侧槽壁的影子
  ribbon((z)=>riverX(z)+2.30, 0.62, P2.rgba(C.waterDeep, 0.22), 0.02);   // 受光侧槽壁（浅）
  // 水纹：成组的短弧笔触。原来每处只画一根横贯河面的长线，压到 1x 就成了一排扫描线。
  // 用独立随机源，免得动这里把整张地面的布局（石板、草、路纹）全重洗一遍。
  const rw = P2.rng(77);
  for (let z=GZ0; z<GZ1; z+=1.3) {
    if (rw()>0.62) continue;
    const rx0=riverX(z), n=2+Math.floor(rw()*2), a=0.2+rw()*0.16;
    for (let k=0;k<n;k++) {
      const rx=rx0+(rw()-0.5)*2.6, w=0.45+rw()*0.55, zz=z+(rw()-0.5)*0.8;
      x.strokeStyle=P2.rgba('#eef7ee',a); x.lineWidth=Math.max(1,0.045*GQ); x.lineCap='round';
      x.beginPath(); x.moveTo(X(rx-w),Z(zz)); x.quadraticCurveTo(X(rx),Z(zz)+0.55,X(rx+w),Z(zz)); x.stroke();
    }
  }
  // 石板：错缝撕边块（描边矩形 + 抖动角）
  // 河道上不铺石板：之前石板照旧印在水面上，凑近看是一块块半透明的方块。
  // rand 的取用顺序保持不变（先算完再跳过），否则整张地面的随机布局都会跟着变一遍。
  for (let z=GZ0; z<GZ1; z+=3.4) for (let wx=-44; wx<44; wx+=5.6) {
    const jx=wx+(Math.round(z/3.4)%2)*2.8+(rnd()-0.5)*0.8, jz=z+(rnd()-0.5)*0.6;
    const w=2.5+rnd()*0.5, h=1.5+rnd()*0.3;
    const col=P2.rgba(rnd()<0.5?C.washWarm:'#ddd0b4',0.34);
    const j1=(rnd()-0.5)*0.3, j2=(rnd()-0.5)*0.3;
    if (Math.abs(jx-riverX(jz))<5.6) continue;
    x.fillStyle=col;
    x.beginPath();
    x.moveTo(X(jx-w+j1),Z(jz-h));
    x.lineTo(X(jx+w+j2),Z(jz-h));
    x.lineTo(X(jx+w),Z(jz+h)); x.lineTo(X(jx-w),Z(jz+h)); x.closePath(); x.fill();
    x.strokeStyle='rgba(150,132,100,.2)'; x.lineWidth=1; x.stroke();
  }
  // 引路线：撕边纸带 + 土黄芯 + 菱形契约纹
  for (let k=0;k<3;k++) ribbon(pathX, PATH_W+0.5-k*0.3, P2.rgba(k===2?C.pathGold:C.pathWarm, 0.34+k*0.22), 0.26-k*0.05);
  for (let z=GZ0; z<GZ1; z+=3.0) {
    const xx=pathX(z)+(rnd()-0.5)*0.5, s=(0.3+rnd()*0.12)*GQ, cy=Z(z);
    x.strokeStyle=P2.rgba('#9a7230',0.5); x.lineWidth=Math.max(1,0.07*GQ);
    x.beginPath(); x.moveTo(X(xx),cy-s); x.lineTo(X(xx)+s*0.65,cy); x.lineTo(X(xx),cy+s); x.lineTo(X(xx)-s*0.65,cy); x.closePath(); x.stroke();
  }
  // 路边草丛：三两根弯笔触，贴着引路带外侧，稀疏成簇
  for (let z=GZ0; z<GZ1; z+=1.7) {
    for (const side of [-1,1]) {
      if (rnd()>0.55) continue;
      const sx=pathX(z)+side*(PATH_W+0.8+rnd()*3.4), sy=z+(rnd()-0.5)*1.2;
      if (Math.abs(sx-pathX(sy))<PATH_W+0.6) continue;
      const gx=X(sx), gy=Z(sy), s=(0.2+rnd()*0.16)*GQ;
      x.strokeStyle=P2.rgba(rnd()<0.5?'#6b7a4e':'#8a8a52',0.4);
      x.lineWidth=Math.max(1,0.045*GQ); x.lineCap='round';
      for (let b=0;b<3;b++){ const ox=(b-1)*s*0.45; x.beginPath(); x.moveTo(gx+ox,gy);
        x.quadraticCurveTo(gx+ox+(b-1)*s*0.5,gy-s*0.9,gx+ox+(b-1)*s*1.1,gy-s*(1.4+rnd()*0.5)); x.stroke(); }
    }
  }
  // 石缝墨点 + 碎石
  drifts((px,py)=>{ if(rnd()<0.55){ x.strokeStyle=P2.rgba(C.stoneDeep,0.26); x.lineWidth=1.2; x.beginPath(); x.moveTo(px,py); x.lineTo(px+5+rnd()*8,py+(rnd()-0.5)*3); x.stroke(); }
    else { x.fillStyle=P2.rgba(C.stoneDeep,0.22); x.beginPath(); x.ellipse(px,py,1.6+rnd()*2,1+rnd()*1.4,rnd()*3,0,7); x.fill(); } });
  // 地面上不做大块光斑：试过，柔边圆斑在 1x 下读成"一块雾抹在纸上"，不如让影子说话。
});
mark('ground');

// ---- 3. 纸艺道具（程序化，第一版风格的松树/岩石/灯笼/帐篷） -----------------------
let rnd = P2.rng(303);
const between=(a,b)=>a+rnd()*(b-a), pick=(a)=>a[Math.floor(rnd()*a.length)];
const D2=D;
// 草叶：先把每根叶片的几何算出来再统一画（花头要挂在叶尖上，必须能回读 tipx/hh）
const grassBlades=(w,h,n)=>{
  const B=[];
  for(let i=0;i<n;i++){
    const t=(i/(n-1)-0.5)*2, x0=t*w*0.24+(rnd()-0.5)*w*0.05;
    B.push({ x0, tipx:Math.max(-w*0.44,Math.min(w*0.44,x0+t*w*0.18+(rnd()-0.5)*w*0.05)), hh:h*(0.66+rnd()*0.34), bw:w*0.075 });
  }
  B.draw=(gg)=>{ for(const b of B){
    gg.beginPath(); gg.moveTo(b.x0-b.bw,0);
    gg.quadraticCurveTo(b.x0+(b.tipx-b.x0)*0.30,h*0.66,b.tipx,b.hh*0.97);
    gg.quadraticCurveTo(b.x0+(b.tipx-b.x0)*0.50+b.bw,h*0.58,b.x0+b.bw,0);
    gg.closePath(); gg.fill(); } };
  return B;
};
const mound = (w, h, lobes = 7, depth = 0.18) => P2.roughen(P2.shape.mound(rnd, { w, h, lobes, depth }), rnd);
const K = {
  // 松树：EX 的分层锯齿冠 + slotted 十字交叉 → 从侧面看也有厚度
  // 尺寸整体收到原来的 ~0.72：主角 3.3 单位，树 3.8~4.9 → 一屏能装下七八棵树而不是三四棵
  pine: () => {
    const h=between(3.5,4.5), w=h*0.54;
    const pts=P2.roughen(EX.shape.pine(rnd,{w,h,tiers:4}),rnd);
    return [pts, EX.paintPine({leaf:C.pine, trunk:C.wood},{tiers:4})];
  },
  // 阔叶树：圆润多瓣树冠 + 十字交叉，第一版那种民俗 print 感
  tree: () => {
    const h=between(3.6,4.7), w=h*between(0.62,0.72);
    const pts=P2.roughen(EX.shape.tree(rnd,{w,h,lobes:7+Math.floor(rnd()*3),canopy:0.7}),rnd);
    return [pts, EX.paintTree({leaf:pick(['#c99a3f','#8a9a4e','#b8632c']), trunk:C.wood},{trunkTop:0.3,leaves:12})];
  },
  // 秋枫：橙红赭石的圆冠，参考图里占比最大的那种树
  maple: () => {
    const h=between(3.2,4.3), w=h*between(0.66,0.78);
    const pts=P2.roughen(EX.shape.tree(rnd,{w,h,lobes:8+Math.floor(rnd()*3),canopy:0.72}),rnd);
    return [pts, EX.paintTree({leaf:pick(['#d3762f','#c25a2c','#dfa03c','#b8542c']), trunk:C.wood},{trunkTop:0.26,leaves:14,berries:rnd()<0.4?'#f0d9a0':null})];
  },
  // 台地：一片宽而低的纸板坡，表面三层横向岩层 + 草沿——参考图里那种一层层叠起来的纸地形
  terrace: () => {
    const w=between(7.5,12), h=between(2.0,3.0), N=7;
    const top=[]; for(let i=0;i<=N;i++){ const t=i/N; top.push([-w/2+w*t, h*(0.70+0.30*Math.sin(t*Math.PI)*(0.72+rnd()*0.28))]); }
    const pts=P2.shape.fromDrawing((gg)=>{
      gg.beginPath(); gg.moveTo(-w/2,0);
      for(const [tx,ty] of top) gg.lineTo(tx,ty);
      gg.lineTo(w/2,0); gg.closePath(); gg.fill();
    },{w:w*1.02,h:h*1.06,res:64,name:'terrace'});
    return [pts, EX.paintCliff({earth:pick(['#c19a6b','#b98f5e','#cbab7c']), grass:pick(['#8fa05a','#7e9350','#9aa864']), stone:'#c2b79c'},{strata:3,stones:4,grassLip:true})];
  },
  // 篱笆：把"院子/田"从野地里分出来（参考图里成片的田要边界）
  fence: () => {
    const h=between(0.9,1.15), w=between(3.6,5.2);
    return [EX.shape.fence({w,h,pickets:6+Math.round(rnd()*3),railH:0.3}),
      EX.paintWood({wood:'#b57a44', ink:'#4a2c14'},{planks:3})];
  },
  // 灌木：矮丛，成组放，增加中景层次
  bush: () => {
    const w=between(1.5,2.05), h=w*between(0.72,0.86);
    return [mound(w,h,8,0.14), EX.paintBush({leaf:pick(['#7c9463','#8a9c55','#5d7a54'])},{bands:2,motifs:rnd()<0.45})];
  },
  // 草丛：一簇扇形草叶（不是矮圆丘——圆丘在远处会读成一块深绿水洼）
  // 叶片要够宽、够聚拢：太细＋外张会被切边的深色轮廓吃掉，读成一圈铁丝
  tuft: () => {
    const w=between(1.15,1.75), h=between(0.85,1.3), blades=4+Math.floor(rnd()*2);
    const B=grassBlades(w,h,blades);
    const pts=P2.shape.fromDrawing((gg)=>{ B.draw(gg); D2.ell(gg,0,h*0.075,w*0.30,h*0.062); },
      // 画框要留余量：外张的叶尖会顶出 w/2，不给余量就被裁成平头
      {w:w*1.5,h:h*1.16,res:68,simplify:0.34,name:'tuft'});
    return [pts,(P)=>{ P.gradient(P2.shade('#96a163',0.24),P2.shade('#63763f',-0.06),0.4); P.felt(0.5);
      P.marks('tick',{color:P2.shade('#63763f',-0.3),alpha:0.26,size:0.03,angle:0.1});
      P.innerShade('#39461f',{alpha:0.26,blurPx:6}); }];
  },
  // 野花：同一簇草叶 + 三朵实心小花。花头必须长在叶尖上：独立漂在旁边的小圆会被
  // "只保留最大连通块"丢掉，只剩剪影外的彩色色块（读成三颗蘑菇）
  flower: () => {
    const w=between(1.3,1.9), h=between(0.9,1.35), blades=4+Math.floor(rnd()*2);
    const col=pick(['#e8b655','#e08a5c','#f2d9a6','#d9705c']);
    const B=grassBlades(w,h,blades);
    // 花头取叶片中线（贝塞尔）上的点：叶尖会随弯曲偏移，直接摆在 tipx 上会有一半落在叶片外，
    // 于是被"只保留最大连通块"丢掉
    const onBlade=(b,k)=>{ const c=[b.x0+(b.tipx-b.x0)*0.30,h*0.66], p2=[b.tipx,b.hh*0.97], m=1-k;
      return [m*m*b.x0+2*m*k*c[0]+k*k*p2[0], 2*m*k*c[1]+k*k*p2[1]]; };
    const heads=[B[1],B[blades>>1],B[blades-2]].map((b,i)=>onBlade(b,0.66+i*0.03));
    const pts=P2.shape.fromDrawing((gg)=>{
      B.draw(gg);
      for(const [hx,hy] of heads) D2.ell(gg,hx,hy,w*0.055,w*0.040);
      D2.ell(gg,0,h*0.075,w*0.30,h*0.062);
    },{w:w*1.5,h:h*1.16,res:72,simplify:0.34,name:'flower'});
    // P.draw 的坐标系和 fromDrawing 一样（形状单位、原点在底边中央），花头直接用绘制坐标
    return [pts,(P)=>{
      P.gradient(P2.shade('#8aa05e',0.2),P2.shade('#637a44',-0.08),0.4); P.felt(0.5);
      P.draw((gg)=>{ gg.fillStyle=col;
        for(const [hx,hy] of heads) D2.ell(gg,hx,hy,w*0.043,w*0.031);
        gg.fillStyle='rgba(255,252,240,.7)';
        for(const [hx,hy] of heads) D2.ell(gg,hx-w*0.011,hy+w*0.010,w*0.012,w*0.009);
      });
      P.innerShade('#39461f',{alpha:0.24,blurPx:6}); }];
  },
  mushroom: () => [EX.props.mushroom(between(1.1,1.6)), EX.paintMushroom({})],
  // 岩石：一块对折立起来的纸——左受光面 / 右背光面 / 顶上折缝，俯视角下也有体积
  rock: () => {
    const w=between(1.7,2.45), h=w*between(0.5,0.74), c=pick(['#cbb896','#c1b08c','#d3c3a4']);
    const pts=P2.shape.fromDrawing((gg)=>{
      D2.poly(gg,[[-w/2,0],[-w*0.42,h*0.60],[-w*0.19,h*0.97],[w*0.11,h*0.86],[w*0.37,h*0.52],[w/2,0]]);
      D2.poly(gg,[[-w*0.19,h*0.97],[-w*0.05,h*0.42],[w*0.06,h*0.40],[w*0.11,h*0.86]]);
    },{w,h,res:64,name:'rock'});
    return [pts,(P)=>{
      P.gradient(P2.shade(c,0.16),P2.shade(c,-0.08),0.55); P.felt(1.2);
      P.layer((gg)=>D2.poly(gg,[[-w*0.52,0],[-w*0.30,h*0.78],[-w*0.02,h*0.44],[0.02,0]]), P2.shade(c,0.24), {lip:0.9,shade:0.18,depth:0.8});
      P.layer((gg)=>D2.poly(gg,[[w*0.52,0],[w*0.33,h*0.62],[w*0.02,h*0.34],[0.02,0]]), P2.shade(c,-0.20), {lip:0.15,shade:0.55,depth:0.8});
      P.marks('dot',{color:P2.shade(c,-0.45),alpha:0.4,size:0.028,density:0.55});
      P.marks('dot',{color:P2.shade(c,0.5),alpha:0.35,size:0.022,density:0.3});
      P.innerShade(P2.shade(c,-0.62),{alpha:0.34,blurPx:9}); }];
  },
  // 远山：平滑山脊 + 贴近地面的低对比色，只做背景层次（不会在路边抢镜头）
  hill: () => {
    const w=between(14,24), h=between(2.8,4.2);
    return [P2.shape.mound(rnd,{w,h,lobes:5,depth:0.07}),
      EX.paintHill({ground:pick(['#c6bb9e','#cec3a6','#bdb297'])})];
  },
  lantern: () => {
    const pts=P2.fromDrawing((gg)=>{ D2.rect(gg,-0.5,0,1,0.25,0.05); D2.rect(gg,-0.15,0.25,0.3,0.55);
      D2.rect(gg,-0.45,0.8,0.9,0.65,0.05); D2.poly(gg,[[-0.72,1.45],[0.72,1.45],[0.42,1.85],[-0.42,1.85]]); D2.ell(gg,0,1.95,0.12,0.1); },{w:1.6,h:2.05,name:'lantern'});
    return [pts,(P)=>{ const {box}=P;
      P.gradient(P2.shade(C.stone,0.1),P2.shade(C.stoneDeep,-0.14),0.5); P.felt(0.5);
      P.draw((gg)=>{ gg.fillStyle=C.lantern; gg.globalAlpha=0.9; gg.fillRect(box.x0+box.w*0.3,box.y0+box.h*0.4,box.w*0.4,box.h*0.3); gg.globalAlpha=1; });
      P.glow((gg)=>{ gg.fillStyle=C.lantern; gg.fillRect(box.x0+box.w*0.3,box.y0+box.h*0.4,box.w*0.4,box.h*0.3); });
      P.innerShade(P2.shade(C.stoneDeep,-0.5),{alpha:0.3,blurPx:7}); }];
  },
  // 竹林：三根粗细不一的竹竿 + 竹节 + 斜出叶片，成丛才像竹子（单根像旗杆）
  bamboo: () => {
    const h=between(3.3,4.4), w=h*0.48;
    const stalk=(x0,hh,ww)=>(gg)=>{
      D2.rect(gg,x0-ww/2,0,ww,hh,ww*0.4);
      for(let i=1;i<=3;i++){ const yy=hh*i/3.6; D2.rect(gg,x0-ww*0.75,yy,ww*1.5,ww*0.34,ww*0.15); }
      for(const [sx,yy] of [[-1,hh*0.58],[1,hh*0.72],[-1,hh*0.84],[1,hh*0.9]])
        D2.poly(gg,[[x0,yy],[x0+sx*w*0.42,yy+h*0.12],[x0+sx*w*0.36,yy+h*0.17],[x0,yy+h*0.06]]);
    };
    const pts=P2.fromDrawing((gg)=>{
      D2.rect(gg,-w*0.40,0,w*0.80,h*0.045,w*0.02);              // 根部连成一片（也读作土墩）
      stalk(-w*0.24,h*0.86,w*0.10)(gg); stalk(w*0.02,h*1.0,w*0.115)(gg); stalk(w*0.24,h*0.78,w*0.085)(gg);
      D2.ell(gg,0,h*0.065,w*0.40,h*0.055);
    },{w:w*1.6,h:h*1.12,res:110,name:'bamboo'});
    return [pts,(P)=>{ P.gradient(P2.shade(C.pine,0.18),P2.shade(C.pineDeep,-0.02),0.4); P.felt(0.6);
      P.marks('tick',{color:P2.shade(C.pineDeep,-0.3),alpha:0.32,size:0.03,angle:0.05});
      P.innerShade(P2.shade(C.pineDeep,-0.55),{alpha:0.34,blurPx:8}); }];
  },
  // 帐篷：两面坡的帆布（左亮右暗）+ 顶脊 + 深门洞 + 门帘 + 小旗，俯视角下能读出"有个尖顶"
  tent: () => {
    const w=between(2.9,3.6), h=w*1.06;
    const pts=P2.fromDrawing((gg)=>{ D2.poly(gg,[[-w*0.5,0],[w*0.5,0],[0,h*0.84]]); D2.rect(gg,-w*0.02,h*0.82,w*0.04,h*0.2,w*0.02);
      D2.poly(gg,[[w*0.02,h*0.99],[w*0.3,h*0.94],[w*0.02,h*0.88]]); },{w,h,name:'tent'});
    return [pts,(P)=>{ const {box}=P;
      P.gradient('#e9d8ae','#c9ae7c',0.4); P.felt(0.7);
      // 右半坡背光：一整块暗面，尖顶的"两个面"就出来了
      P.layer((gg)=>D2.poly(gg,[[-w*0.02,0],[w*0.52,0],[w*0.04,h*0.82]]), '#bfa173', {lip:0.3,shade:0.35,depth:0.9});
      // 左半坡受光
      P.layer((gg)=>D2.poly(gg,[[-w*0.52,0],[-w*0.01,0],[-w*0.01,h*0.80]]), '#f0e0b8', {lip:0.8,shade:0.1,depth:0.9});
      P.draw((gg)=>{
        gg.strokeStyle='#8f6b40'; gg.lineWidth=3*P.px; gg.lineCap='round';
        gg.beginPath(); gg.moveTo(box.x0+box.w*0.03,box.y0+box.h*0.03); gg.lineTo(box.x0+box.w*0.5,box.y0+box.h*0.84); gg.stroke(); // 门缝
        gg.fillStyle='#5c3a20'; gg.beginPath();                       // 门洞
        gg.moveTo(box.x0+box.w*0.40,box.y0); gg.lineTo(box.x0+box.w*0.40,box.y0+box.h*0.24);
        gg.lineTo(box.x0+box.w*0.60,box.y0+box.h*0.24); gg.lineTo(box.x0+box.w*0.60,box.y0); gg.closePath(); gg.fill();
        gg.fillStyle='#b06a33'; gg.beginPath();                       // 掀开的门帘
        gg.moveTo(box.x0+box.w*0.40,box.y0+box.h*0.24); gg.lineTo(box.x0+box.w*0.5,box.y0+box.h*0.46);
        gg.lineTo(box.x0+box.w*0.60,box.y0+box.h*0.24); gg.closePath(); gg.fill();
        gg.fillStyle='#c9483a'; gg.beginPath();                       // 顶端小旗
        gg.moveTo(box.x0+box.w*0.52,box.y0+box.h*0.99); gg.lineTo(box.x1,box.y0+box.h*0.93);
        gg.lineTo(box.x0+box.w*0.52,box.y0+box.h*0.87); gg.closePath(); gg.fill(); });
      P.innerShade('#5a3d22',{alpha:0.28,blurPx:8}); }];
  },
  // 民居：街角得有一栋房子才叫街角（纸拼贴墙面 + 陶土瓦顶 + 亮窗 + 拱门 + 爬藤）
  house: () => {
    const h=between(3.5,4.2), w=h*between(0.86,0.96), wallH=h*0.58;
    const pts=EX.shape.house({w,wallH,roofH:h-wallH,overhang:w*0.08,chimney:rnd()<0.6});
    return [pts, EX.paintHouse({wall:'#f0e2c4', roof:C.roof, window:'#f8cf7c', ink:'#3a2a1c',
      door:'#3f7d74', trim:'#f7eddb', frame:'#b0834e', chimney:'#a8583a', glow:true},{wallH, windows:2})];
  },
  // 茶摊：矮桌 + 桌上一只壶（茶摊没有摊位就不像茶摊）；s = 整体缩放，方便摆一张矮凳
  table: (s=1) => {
    const pts=P2.fromDrawing((gg)=>{
      const S=(v)=>v*s;
      D2.rect(gg,S(-0.95),S(0.92),S(1.9),S(0.17),S(0.05));                          // 桌面
      D2.rect(gg,S(-0.80),S(0),S(0.13),S(0.95),S(0.04)); D2.rect(gg,S(0.67),S(0),S(0.13),S(0.95),S(0.04)); // 桌腿
      D2.rect(gg,S(-0.80),S(0.34),S(1.6),S(0.09),S(0.03));                           // 横撑
      D2.ell(gg,S(0),S(1.30),S(0.30),S(0.22));                                       // 茶壶
      D2.rect(gg,S(0.26),S(1.28),S(0.30),S(0.08),S(0.03));                           // 壶嘴
      D2.rect(gg,S(-0.04),S(1.50),S(0.10),S(0.10),S(0.03));                          // 壶盖
      D2.ell(gg,S(-0.42),S(1.06),S(0.11),S(0.07)); D2.ell(gg,S(0.40),S(1.06),S(0.09),S(0.06)); // 茶碗
    },{w:2.1*s,h:1.65*s,name:'table'});
    return [pts,(P)=>{ P.gradient('#a9793f','#7a5227',0.4); P.felt(0.5); P.marks('hatch',{color:'#5c3c1c',alpha:0.25,size:0.06,angle:0.2});
      P.innerShade('#4a2c14',{alpha:0.3,blurPx:7}); }];
  },
  // 篝火：柴堆 + 三片火舌（营地的那一点暖光）
  fire: () => {
    const pts=P2.fromDrawing((gg)=>{ D2.rect(gg,-0.95,0,1.9,0.2,0.08);
      D2.poly(gg,[[-0.42,0.14],[-0.06,0.9],[-0.18,0.14]]);
      D2.poly(gg,[[0.02,0.14],[0.4,1.15],[0.2,0.14]]);
      D2.poly(gg,[[-0.16,0.14],[0.1,0.66],[0.2,0.14]]);
    },{w:2.0,h:1.2,name:'fire'});
    return [pts,(P)=>{ P.fill('#6b4a2c'); P.draw((gg)=>{ gg.fillStyle='#ef9a3c'; gg.beginPath();
        gg.moveTo(P.box.x0+P.box.w*0.36,P.box.y0+P.box.h*0.2); gg.lineTo(P.box.x0+P.box.w*0.5,P.box.y0+P.box.h*0.95);
        gg.lineTo(P.box.x0+P.box.w*0.66,P.box.y0+P.box.h*0.2); gg.closePath(); gg.fill();
        gg.fillStyle='#ffd27a'; gg.beginPath();
        gg.moveTo(P.box.x0+P.box.w*0.44,P.box.y0+P.box.h*0.2); gg.lineTo(P.box.x0+P.box.w*0.5,P.box.y0+P.box.h*0.6);
        gg.lineTo(P.box.x0+P.box.w*0.57,P.box.y0+P.box.h*0.2); gg.closePath(); gg.fill(); });
      P.glow((gg)=>{ gg.fillStyle='#ffb347'; gg.beginPath(); gg.arc(P.box.x0+P.box.w*0.5,P.box.y0+P.box.h*0.45,P.box.w*0.32,0,7); gg.fill(); });
      P.innerShade('#3a2410',{alpha:0.28,blurPx:6}); }];
  },
  // 蒲公英：营地/街角的点缀，也是温迪彩蛋的出处
  dandelion: () => {
    const pts=P2.fromDrawing((gg)=>{ D2.rect(gg,-0.035,0,0.07,0.62,0.02);
      D2.ell(gg,0,0.74,0.2,0.18); for(let i=0;i<7;i++){ const a=i/7*Math.PI*2;
        D2.poly(gg,[[Math.cos(a)*0.14,0.74+Math.sin(a)*0.12],[Math.cos(a)*0.34,0.74+Math.sin(a)*0.26],[Math.cos(a)*0.2,0.74+Math.sin(a)*0.2]]); }
    },{w:0.8,h:1.0,name:'dandelion'});
    return [pts,(P)=>{ P.fill('#dfe6cf'); P.innerShade('#8a9c7a',{alpha:0.25,blurPx:4}); }];
  },
  // 前景芦苇：贴着镜头的一大丛草——参考图上下两端那层虚焦的前景，靠它把画面"框"住
  fgReeds: () => {
    const w=between(3.2,4.0), h=between(3.4,4.4), B=grassBlades(w,h,8);
    const pts=P2.fromDrawing((gg)=>{ B.draw(gg); D2.ell(gg,0,h*0.05,w*0.34,h*0.05); },
      {w:w*1.5,h:h*1.12,res:150,simplify:0.25,name:'fgReeds'});
    return [pts,(P)=>{ P.gradient(P2.shade('#8a9a4e',0.2),P2.shade('#5d7a44',-0.1),0.4); P.felt(0.6);
      P.marks('tick',{color:P2.shade('#4a5c30',-0.2),alpha:0.3,size:0.04,angle:0.1});
      P.innerShade('#2f3a1c',{alpha:0.34,blurPx:8}); }];
  },
};
// 参与"趴着 → 立起"的纸片（主角、NPC、石像各有自己的逻辑，不在这里）
const WORLD=[];
// DEFERRED：这一批纸片是开局之后补印的，先收着（等玩家走进画面再立起来，见 logic()）
let DEFERRED=false;
// 各类纸片自己的"纸板厚度"（世界单位）。树石屋这些"块状物"要厚，才立得住、才有立在纸面上的体积；
// 草花蘑菇是薄薄一张纸，不给厚度。厚度只影响切边那一圈断面，不会往外扩。
// 厚度要"细"：暗断面一旦按 0.2 以上给，就会沿着树冠每一个锯齿轮廓压出一圈深边 —— 读成描边而不是厚度。
// 0.05~0.08 在 1x 下只有 1~2px，刚好是"卡纸切边"那个量级。
const THICK={ pine:0.06, tree:0.06, maple:0.06, bamboo:0.05, rock:0.07, bush:0.05, house:0.08, tent:0.07,
  fence:0.03, lantern:0.04, terrace:0.08, hill:0.05, table:0.03 };
// 贴地小件（草/花/蘑菇/灌木）走轻量印刷：屏幕上只有 30~60 px，断面与背面读不出来，
// 却要为每片多开三张全尺寸画布。九百多张加起来就是十几秒的开机时间。
// 石头不进这一批：它有厚度、有投影，"立在纸上"的体积感就靠那两样。
const LITE = QS.get('lite') !== '0';
const LITE_KINDS = { tuft:1, flower:1, mushroom:1, bush:1 };
const place=(kind,x,z,o={})=>{
  const src=typeof kind==='string'?K[kind]():kind;
  const th=typeof kind==='string'?(THICK[kind]||0):0;
  const p=H.piece(src[0],src[1],{x,z,hidden:DEFERRED,thickness:th,lite:!!(LITE&&LITE_KINDS[kind]),...o});
  p.kind=typeof kind==='string'?kind:'custom'; if(!o.noWake) WORLD.push(p); return p; };
const pieceKinds={ rock:'rock', pine:'pine', tree:'tree', bamboo:'bamboo' };

// ---- 4. 用户纸艺角色图做成"透明艺术层压卡" --------------------------------------
// 关键：贴图和切边必须用同一套「形状坐标」（y 向上、原点在底边中央）。printCard 的坐标是 y 向上，
// 直接 drawImage(im, x, h, w, -h) 会被上下颠倒（切边和贴图各翻一次就错位，多出来的那圈被纸张
// 底色填成白边）。这里统一用 translate(-Wc/2, height) + scale(1,-1) 把图正过来，切边/贴图完全重合。
function imageCard(kind, height){
  const im=IMG[kind];
  const ratio = im && im.complete && im.naturalWidth ? im.naturalWidth/im.naturalHeight : 0.8;
  const Wc = height*ratio;
  const draw = (gg)=>{
    if(im && im.complete && im.naturalWidth){
      gg.save(); gg.translate(-Wc/2, height); gg.scale(1,-1); gg.drawImage(im, 0, 0, Wc, height); gg.restore();
    } else gg.fillRect(-Wc*0.3, 0, Wc*0.6, height);
  };
  const pts = P2.shape.fromDrawing(draw, { w:Wc, h:height, res:220, simplify:0.5, name:'sprite-'+kind });
  // 纸纤维只叠在角色自己的像素上（source-atop）。原来靠 printCard 的 P.paper + applyTooth 铺纸，
  // 那两个都是"遍历整张画布"的：applyTooth 会把 alpha=0 的像素直接涂成纸纹色（alpha≈0.45），
  // P.paper 的 multiply 又把纸色铺满整个轮廓 —— 角色图里本来就透明的孔洞（长袍下摆两腿之间）
  // 于是被填成一块奶油白。所以角色卡改成 noPaper + tooth:0，纤维在这里自己叠，孔洞才是真透明。
  const paint = (P)=>{
    draw(P.g);
    const c2 = P.g.canvas, g2 = P.g;
    g2.save(); g2.setTransform(1, 0, 0, 1, 0, 0);
    g2.globalCompositeOperation = 'source-atop';
    g2.globalAlpha = 0.18;
    const pat = g2.createPattern(SPRITE_SHEET, 'repeat');
    if (pat) { g2.fillStyle = pat; g2.fillRect(0, 0, c2.width, c2.height); }
    g2.restore();
    // 底部压一层暗：卡片是"站在"纸面上的，靠近地面的一侧要收暗，否则整块像浮着的贴纸
    P.innerShade('#2a1608',{alpha:0.20,blurPx:16,dx:0,dy:-0.055});
  };
  return [pts, paint];
}
// 角色卡统一走：高打印分辨率（不然 28px/单位会把脸糊成一团）+ 纸纤维压印 + 细墨线 + 纸板厚度
// thickness：卡片断面挤出 0.14 单位（≈ 屏幕上 5~7px 的一圈纸板边），立起来后才出现
// noPaper + tooth:0 是"孔洞要真透明"的必要条件，纸纤维改在 paint 里用 source-atop 叠（见上）
const SPRITE_SHEET = P2.paperSheet({ size: 384, color: '#fbf4e8', seed: 5 });
const SPRITE_OPTS = { sharp:true, noRim:true, inkEdge:true, ppu:112, thickness:0.14, noPaper:true, tooth:0 };

mark('props');
// ---- 5. 五节点 ------------------------------------------------------------------
const NODES=[
  {id:'hutao', z:-2, name:'往生堂', kind:'hutao', h:3.3},
  {id:'tiantiezui', z:-14, name:'三碗不过港', kind:'tiantiezui', h:3.3},
  {id:'yede', z:-24, name:'茶摊', kind:'yede', h:3.3},
  {id:'camp', z:-34, name:'丘丘人营地', kind:'hilichurl', h:3.0},
  {id:'venti', z:-42, name:'街角', kind:'venti', h:3.3},
];
const DIALOG={
  hutao:[{who:'钟离',line:'记在往生堂账上。'},{who:'胡桃',line:'阿嚏——哎呀呀，这大半夜的，谁在惦记本堂主？'}],
  tiantiezui:[{who:'田铁嘴',line:'漂亮！就得有这样的心态才能入戏！本君正是岩王帝君！'}],
  yede:[{who:'叶德',line:'得了吧，是你懂岩王爷还是我懂岩王爷？'},{who:'钟离',line:'……'}],
  camp:[{who:'钟离',line:'天动万象！'}],
  venti:[{who:'温迪',line:'老爷子，你做起事来还是那么出人意料。'}],
};
// 石化：同一个剪影印成一张石头卡（天星砸下来换成它，比"把卡片合拢成一条线"读得懂）
function statueCard(kind,h){
  const [pts]=imageCard(kind,h);
  return [pts,(P)=>{ P.gradient('#b9b1a4','#9d958a',0.5);
    P.marks('dot',{color:'#6f6a61',alpha:0.4,size:0.028,density:0.9});
    P.marks('hatch',{color:'#8a857c',alpha:0.26,size:0.07,angle:0.12});
    P.innerShade('#3d3933',{alpha:0.5,blurPx:9}); }];
}
const nodePieces={};
for(const n of NODES){
  const x=pathX(n.z);
  const [pts,paint]=imageCard(n.kind,n.h);
  n.piece=H.piece(pts,paint,{x,z:n.z,seed:NODES.indexOf(n)*17+5,...SPRITE_OPTS});
  // 接管弹簧：取消 harness 的开场弹起，节点卡由距离逻辑控制（走近立起、走远倒下）
  n.piece.pending=false; n.piece.spring.reset(0);
  n.piece.wakeR=9.2;                     // 人比草木更早"发现"你，走近先去迎
  nodePieces[n.id]=n.piece;
  // 节点布景
  if(n.id==='hutao'){ place('lantern',x-6.5,n.z-2); place('lantern',x+6.5,n.z-2);
    place(K.rock(),x+10,n.z-3); place(K.bush(),x-8,n.z+1); }
  if(n.id==='tiantiezui'){ place(K.tent(),x+8.5,n.z-2,{yaw:0.12}); place('lantern',x-6.5,n.z-1);
    place(K.rock(),x+11,n.z-3); place(K.bush(),x-9,n.z+1.5); }
  if(n.id==='yede'){ // 茶摊：桌子就摆在叶德手边，茶摊才成立
    place(K.table(),x+3.3,n.z+0.3,{yaw:-0.06});   // 桌子必须落在节点留白圈里（树丛从 5.2 起步），否则会被后补的树埋掉
    place(K.tent(),x+10,n.z-2.5);
    place('lantern',x-6.5,n.z-1); place(K.bush(),x-4.6,n.z+2); }
  if(n.id==='camp'){
    // 石像卡立在丘丘人原来的位置上（不是路中间被主角挡住）
    const [sp,stp]=statueCard('hilichurl',n.h);
    n.statue=H.piece(sp,stp,{x:x-2.9,z:n.z,seed:77,sharp:true,hidden:true,noShadow:true,thickness:0.14});   // 必须和丘丘人同一偏移，石化时才不会横向跳一下
    n.statue.pending=false; n.statue.spring.reset(1); n.statue.noWake=true;
    // 帐篷原来摆在 ±7：正好落在营地留白（5.4）之外，会被后补的树丛挡住。收进留白圈里才看得见。
    place(K.tent(),x-5.0,n.z-0.6); place(K.tent(),x+5.0,n.z-0.6);
    place(K.fire(),x-2.9,n.z+0.7); place(K.fire(),x+2.9,n.z-0.5);
    place(K.rock(),x-6.4,n.z+2.6); place(K.rock(),x+6.4,n.z+2.6);
    place('lantern',x-1.9,n.z+2.3); place('lantern',x+1.9,n.z+2.3); }
  if(n.id==='venti'){ // 街角：一栋民居立住"街角"，两侧竹林收边，地上蒲公英给风
    place(K.house(),x+8.6,n.z-2.6,{yaw:-0.12});
    place(K.tree(),x-7.6,n.z-6.4,{slotted:true,sway:0.6,yaw:0.15});   // 街角两棵行道树，把"街"的纵深感拉出来
    place(K.tree(),x+7.2,n.z-7.4,{slotted:true,sway:0.6,yaw:-0.18});
    place(K.bamboo(),x-11.2,n.z-3.0);
    place(K.dandelion(),x-5,n.z+1.2); place(K.dandelion(),x+5.4,n.z+0.8);
    place('lantern',x+8.5,n.z+2.5); place('lantern',x-9.5,n.z+1.5); place(K.bush(),x-10,n.z+3); }
}

mark('nodes');
// ---- 6. 布景：三层叠纸（近景草石 / 中景树丛人家 / 远景台地山脊）--------------------------
// 参考图的丰富度来自"层次"而不是"数量"：远处一整片台地，中景成丛的秋树与人家，近景贴地的草石。
const pathDist=(x,z)=>{ let d=1e9; for(let s=-4;s<=4;s+=0.5) d=Math.min(d,Math.hypot(x-pathX(z+s),s)); return d; };
// 每个节点留一圈空地，但只有营地需要留得很开（帐篷/丘丘人要看得见）；其余节点 3.2 就够，
// 一律 5.2 的话，走到茶摊/街角时身边会空出一大片秃地。
const NODE_CLEAR=NODES.map(n=>[pathX(n.z),n.z,n.id==='camp'?5.2:3.2]);
const safe=(x,z,m=0)=> pathDist(x,z)>2.1+m && NODE_CLEAR.every(([a,b,r])=>Math.hypot(x-a,z-b)>r+m);
// 草木小件用这条：节点那圈留白是给树/房子/帐篷不挡镜头用的，草花蘑菇铺进去反而自然，
// 一律按 safe() 排掉的话，走到每个 NPC 身边都是一圈秃地。
const softSafe=(x,z,m=0)=> pathDist(x,z)>2.1+m && NODE_CLEAR.every(([a,b])=>Math.hypot(x-a,z-b)>2.6+m);
const Z_TOP=16, Z_BOT=-58;

// ③ 人家：几栋陶土瓦顶小屋 + 篱笆围出的院子（固定几栋，先摆好）
rnd=P2.rng(513);
const HOUSES=[[1,4,9.5],[-1,-8,10.5],[1,-17,11],[-1,-28,11.5],[1,-46,10],[-1,-52,9]];
for(const [side,z,off] of HOUSES){
  const x=pathX(z)+side*off;
  if(!farFromPath(x,z,7)) continue;
  place(K.house(), x, z, { yaw:(rnd()-0.5)*0.35 });
  if(rnd()<0.8) place(K.fence(), x-side*3.4, z+2.6, { yaw:(rnd()-0.5)*0.3 });
  if(rnd()<0.6) place(K.maple(), x+side*1.4, z-3.8, { slotted:true, sway:0.5 });
}
rnd=P2.rng(232);
// 远山：只放在路线最远端与两侧远处（离路 >= 30），做成背景的两三层山脊，绝不贴到路边
const HILLS=[[-38,-30],[-46,-44],[-40,-58],[-30,-72],[38,-28],[46,-44],[40,-58],[26,-72],[0,-74],[-14,-78],[16,-78],[52,-68],[-54,-54]];
for(const [wx,wz] of HILLS){
  if(!farFromPath(wx,wz,30)) continue;
  place(K.hill(), wx, wz, { y:-0.6, yaw:(rnd()-0.5)*0.3, ppu:20 });
}

// ① ② ④ 三层的纸片一共一千多张 —— 同步印完要十几秒，开机就是一片白。
// 所以按 z 分段：开局先只印主角脚下这一段（玩家一眼能看到的），剩下的分小批塞进
// 空闲帧里补完。远处的纸片本来就是"走到才立起来"的，补进来时玩家还没走到。
mark('hills');
const DRESS=['tuft','tuft','tuft','flower','bush','rock','mushroom'];
const CAP={mushroom:5, rock:34};   // 上限按"每一段"算（在 dress() 里重置）：全局累计的话，走到后半程石头蘑菇早就用光了，后半段就秃了
const spots=[];
const cellSeed=(gx,gz)=>(Math.imul(Math.round(gx*10),73856093)^Math.imul(Math.round(gz*10),19349663)^97)>>>0;
rnd=P2.rng(230);
const ph=[rnd()*6.28,rnd()*6.28,rnd()*6.28];
const lush=(x,z)=>0.5+0.25*Math.sin(x*0.13+ph[0])*Math.sin(z*0.15+ph[1])+0.18*Math.sin(x*0.22+z*0.17+ph[2]);

// halfW：只铺 |x| ≤ halfW 的贴地小件。开场第一屏用得上（镜头横向只看得见 ±13 个单位），
// 后面各段照旧铺满 —— 不然一开机就要为看不见的四十米草地付账。
// MSTEP / MTREE：手机屏幕小、算力也小，密度降一档（草花本来就只有三十来个像素，密到看不出差别）。
const MSTEP = MOBILE ? 4.2 : 3.2, MTREE = MOBILE ? 5.3 : 4.4;
function dress(zHi, zLo, halfW = 30){
  const used={};                                    // 每段自己的种类配额
  const sd=(k)=>P2.rng(k+Math.round(zHi*7));      // 每段自己一个种子，段与段之间才不会撞出同一张图
  // ① 远景台地：一层层叠起来的纸板坡，离路 10.5 以上，只做背景
  rnd=sd(511);
  for(let z=zHi-2; z>=zLo; z-=7.4){
    for(const side of [-1,1]){
      if(rnd()<0.15) continue;
      const off=11+rnd()*8, x=pathX(z)+side*off, zz=z+(rnd()-0.5)*4;
      if(!farFromPath(x,zz,10.5)) continue;
      place(K.terrace(), x, zz, { y:-0.3, yaw:(rnd()-0.5)*0.14, noShadow:true, ppu:26 });
    }
  }
  // ② 中景树丛：3~5 棵混栽（秋枫为主，松树压深色），成丛才有参考图那种林子
  rnd=sd(512);
  for(let z=zHi; z>=zLo; z-=MTREE){
    for(const side of [-1,1]){
      if(rnd()<0.24) continue;
      const cx=pathX(z)+side*(4.4+rnd()*6.2), cz=z+(rnd()-0.5)*2.4;
      if(!farFromPath(cx,cz,3.6) || !safe(cx,cz,2.0)) continue;   // 节点周围留一圈空地：营地不能被树埋掉
      const n=(MOBILE?2:3)+Math.floor(rnd()*3);
      for(let i=0;i<n;i++){
        const ax=cx+(rnd()-0.5)*3.4, az=cz+(rnd()-0.5)*2.6;
        if(!farFromPath(ax,az,3.8)) continue;
        const k = rnd()<0.5?'maple':(rnd()<0.5?'pine':'tree');
        place(k, ax, az, { slotted:true, sway:0.6, yaw:(rnd()-0.5)*0.5 });
      }
    }
  }
  // ④ 近景：草、花、石、蘑菇、灌木铺满（格子撒，避开路面与节点）
  const HW=Math.min(30, halfW);
  for(let gz=zHi; gz>=zLo; gz-=MSTEP) for(let gx=-HW; gx<=HW; gx+=MSTEP){
    rnd=P2.rng(cellSeed(gx,gz));
    const x=gx+(rnd()-0.5)*2.0, z=gz+(rnd()-0.5)*2.0, l=lush(x,z);
    if(l<0.18 || rnd()<0.07 || spots.some(([a,b])=>Math.hypot(x-a,z-b)<1.8)) continue;
    if(!softSafe(x,z,0.4)) continue;
    spots.push([x,z]);
    // 3~4 件不同道具成组
    // 种类上限用完时不能原地空转：可用种类少于 n 就少摆几件（以前这里会死循环，整页卡住）
    const live=[...new Set(DRESS)].filter(k=>(used[k]||0)<(CAP[k]??Infinity));
    const n=Math.min((MOBILE?2:3)+Math.floor(rnd()*2), live.length);
    const kinds=[]; while(kinds.length<n){ const k=pick(DRESS); if(live.includes(k)&&!kinds.includes(k)) kinds.push(k); }
    kinds.forEach((k,i)=>{
      const px=x+(i-(n-1)/2)*1.25+(rnd()-0.5)*0.8, pz=z+(i%2)*0.8-0.4+(rnd()-0.5)*0.4;
      if(!((k==='bush'||k==='rock') ? safe(px,pz,0.3) : softSafe(px,pz,0.3))) return;
      used[k]=(used[k]||0)+1;
      if(k==='bush'){ // 双层灌木：后深前浅、前片略近，纸片叠出来的厚度
        const w=between(2.2,2.8), col=pick(['#7d9160','#8a9c55','#5f7a52']), yw=(rnd()-0.5)*0.5;
        WORLD.push(H.piece(mound(w,w*0.56,6,0.2), EX.paintBush({leaf:P2.shade(col,-0.12)}), {x:px,z:pz,yaw:yw,sway:0.4,tooth:0,hidden:DEFERRED,lite:LITE,seed:(rnd()*9999)|0}));
        WORLD.push(H.piece(mound(w*0.8,w*0.44,7,0.22), EX.paintBush({leaf:P2.mix(col,'#f2e3c0',0.08)},{bands:1}), {x:px+w*0.05,z:pz+0.5,yaw:yw,sway:0.4,tooth:0,hidden:DEFERRED,lite:LITE,seed:(rnd()*9999)|0}));
      } else place(k, px, pz, { yaw:(rnd()-0.5)*0.7, sway:['tuft','flower'].includes(k)?0.5:0, noShadow:['tuft','flower','mushroom'].includes(k), tooth:0 });
    });
  }
  // 路肩：贴着引路带再补一层低矮草丛，让"走路"的边界看得见
  rnd=sd(233);
  for(let z=zHi; z>=zLo; z-=2.4){
    for(const side of [-1,1]){
      if(rnd()>0.5) continue;
      const sx=pathX(z)+side*(2.3+rnd()*2.0), sz=z+(rnd()-0.5)*1.2;
      if(!softSafe(sx,sz,0.15)) continue;
      place(rnd()<0.68?'tuft':'flower', sx, sz, { yaw:(rnd()-0.5)*0.8, sway:0.5, noShadow:true, tooth:0 });
    }
  }
  // 新补进来的纸片都先收着，等玩家走到画面里再"立起来"
  if(DEFERRED) for(const p of WORLD) if(p._up===undefined) p.hidden=true;
}

// 开局这段是同步印的：只印主角脚边、镜头确实看得见的那一片（z 16→0，横向 ±13）。
// 从前是 z 16→-4、横向 ±30 —— 一杯"看不见的草地"要剪九秒，手机上是半分钟。
dress(Z_TOP, 0, 13);
mark('dress0');
let dzTo = 0;
// 幕布还挂着的时候，把开场这一屏的纵深补上（z 0→-3）：镜头最近处那一道坎必须是齐的，
// 再远的地方玩家得先点一下、走两步才看得到，交给背景补印。
// 每补一段就把百分比写进幕布，CSS 的流光负责"没卡住"的观感。
// 注意第一段之前会有一次一秒左右的等待：H.start() 之后的第一帧要把四百多张卡片贴图上屏，躲不掉。
const BOOT_TO = -3;   // 只要补到镜头最近处的这道坎；再远的地方玩家得先点一下、走两步才看得到
async function bootFill(){
  if (QS.has('boot')) await new Promise(r=>setTimeout(r,4000));   // ?boot：把幕布按住四秒，方便检查进度条
  while (dzTo > BOOT_TO) {
    await breathe();
    const lo = Math.max(BOOT_TO, dzTo-4);
    DEFERRED=true; dress(dzTo, lo, 13); DEFERRED=false; dzTo=lo;   // 同样只铺镜头横向能看见的这一条
    bootMsg(`正在剪纸…… ${Math.min(99, Math.round((Z_TOP-dzTo)/(Z_TOP-Z_BOT)*100))}%`);
  }
}
function dressChunk(){
  window.__chunk=(window.__chunk||0)+1;
  const t0=performance.now();
  while(dzTo>Z_BOT && performance.now()-t0<90){ const lo=Math.max(Z_BOT, dzTo-9); DEFERRED=true; dress(dzTo, lo); dzTo=lo; }
  DEFERRED=false;
  if(dzTo>Z_BOT) setTimeout(dressChunk, 0);
}

// ---- 7. 主角钟离：纸艺卡片，沿路行走 --------------------------------------------
const heroPtsAndPaint = imageCard('zhongli', 3.3);
const hero = H.piece(heroPtsAndPaint[0], heroPtsAndPaint[1], { x:HERO_AT[0], z:HERO_AT[1], seed:901, ...SPRITE_OPTS });
// 钟离站在起点：世界是他展开的，他自己不必趴着
hero.pending=false; hero.spring.reset(1);
H.setHero(hero, { step:0.9 });
mark('hero');

// ---- 8. 小纸片粒子：彩蛋/天星扬尘都用它 -----------------------------------------
const sparks=[];
function sparkCard(w,h,drawFn,color){
  const pts=P2.shape.fromDrawing(drawFn,{w,h,res:110,simplify:0.4,name:'spark'});
  const paint=(P)=>{ P.fill(color); P.innerShade(P2.shade(color,-0.45),{alpha:0.3,blurPx:3,dx:0.06,dy:-0.06}); };
  return [pts,paint];
}
function spark(card,{x,z,y0=0,dx=0,dz=0,dy=2.2,dur=1.5,delay=0}){
  const [pts,paint]=card;
  const p=H.piece(pts,paint,{x,z,y:y0,sharp:true,float:true,ppu:120,noRim:true,noPaper:true,inkEdge:true,seed:(Math.random()*9999)|0});
  p.pending=false; p.spring.reset(1); p.hidden=delay>0;
  sparks.push({p,x0:x,z0:z,y0,dx,dy,dz,dur,delay,t0:performance.now()/1000});
  return p;
}
function updateSparks(now){
  for(let i=sparks.length-1;i>=0;i--){
    const s=sparks[i], k=(now-s.t0-s.delay)/s.dur;
    if(k<0){ s.p.hidden=true; continue; }
    const e=1-Math.pow(1-Math.min(1,k),2);   // ease-out
    s.p.hidden=false;
    s.p.x=s.x0+s.dx*e+Math.sin(k*5.5+s.delay*6)*0.3*e;
    s.p.z=s.z0+s.dz*e;
    s.p.y=s.y0+s.dy*e;
    if(k>=1){ s.p.hidden=true; sparks.splice(i,1); }
  }
}
// 彩蛋用的小卡片
const CARD_BFLY = sparkCard(0.72,0.62,(gg)=>{
  D2.ell(gg,-0.17,0.34,0.18,0.24); D2.ell(gg,0.17,0.34,0.18,0.24); D2.rect(gg,-0.04,0.16,0.08,0.34,0.03);
  D2.ell(gg,-0.2,0.44,0.05,0.06); D2.ell(gg,0.2,0.44,0.05,0.06);
},'#efb347');
const CARD_SCRAP = sparkCard(0.3,0.3,(gg)=>{ D2.poly(gg,[[0,0.3],[0.14,0.16],[0,0.02],[-0.14,0.16]]); },'#e7cfa0');
const CARD_STEAM = sparkCard(0.22,0.85,(gg)=>{ D2.rect(gg,-0.07,0.06,0.14,0.5,0.07); D2.ell(gg,0,0.66,0.09,0.14); },'rgba(252,248,238,0.85)');
const CARD_FLUFF = sparkCard(0.34,0.34,(gg)=>{
  for(let i=0;i<6;i++){ const a=i/6*Math.PI*2; D2.poly(gg,[[0,0.17],[Math.cos(a)*0.17,0.17+Math.sin(a)*0.17],[Math.cos(a+0.5)*0.1,0.17+Math.sin(a+0.5)*0.1]]); }
  D2.ell(gg,0,0.17,0.07,0.07);   // 花心：六瓣只在中心点相交，栅格化后会断开成六块
},'#f4f0e2');

// 每个节点一个独立小彩蛋（空格触发，营地是「天动万象」）
const EGGS={
  hutao:{ label:'灯笼', run:(n)=>{ const x=n.piece.x, z=n.z;
    for(let i=0;i<3;i++) spark(CARD_BFLY,{x:x+(i-1)*1.1,z:z+1.2,y0:1.4+i*0.3,dx:(i-1)*1.6,dy:2.6,dz:0.6,dur:2.0,delay:i*0.16});
    mood('往生堂的纸灯，亮了。',2.0); } },
  tiantiezui:{ label:'醒木', run:(n)=>{ const x=n.piece.x, z=n.z;
    for(let i=0;i<7;i++) spark(CARD_SCRAP,{x:x,z:z+1,y0:1.8,dx:(i-3)*1.1,dy:1.5+Math.random(),dz:(i%2?1:-1)*0.9,dur:1.3,delay:i*0.03});
    mood('啪！——且听下回分解。',1.8); } },
  yede:{ label:'茶气', run:(n)=>{ const x=n.piece.x, z=n.z;
    for(let i=0;i<3;i++) spark(CARD_STEAM,{x:x-2.6+i*0.5,z:z+0.4,y0:1.3,dx:(i-1)*0.5,dy:2.2,dur:2.2,delay:i*0.25});
    mood('茶还烫着呢。',1.6); } },
  venti:{ label:'风', run:(n)=>{ const x=n.piece.x, z=n.z;
    for(let i=0;i<6;i++) spark(CARD_FLUFF,{x:x+(i%3-1)*1.4,z:z+0.8+((i*0.7)%1.6),y0:1.0+((i*0.9)%1.4),dx:(i%2?1.8:-1.6),dy:2.0,dz:-1.2,dur:2.4,delay:i*0.12});
    mood('愿风神护佑你。',1.8); } },
};

// ---- 9. 互动：对话 / 营地战斗 / 天星 --------------------------------------------
const ui={ area:document.getElementById('area'), prompt:document.getElementById('prompt'),
  dlg:document.getElementById('dialogue'), who:document.getElementById('dialogue').querySelector('.who'),
  line:document.getElementById('dialogue').querySelector('.line'), mood:document.getElementById('mood'),
  hint:document.getElementById('hint'),
  mapFill:document.getElementById('mapFill'), mapDots:document.getElementById('mapDots'),
  mapHere:document.getElementById('mapHere'), mapGoal:document.getElementById('mapGoal') };
const dotEls=NODES.map(n=>{ const d=document.createElement('div'); d.className='dot'; d.title=n.name;
  d.style.left=((Z_START-n.z)/(Z_START-Z_END)*100)+'%'; ui.mapDots.appendChild(d); return d; });
const meDot=document.createElement('div'); meDot.className='dot me'; ui.mapDots.appendChild(meDot);
const CAMP=NODES.find(n=>n.id==='camp');
const G={ dialog:null, line:0, area:'', areaT:0, moodT:0, keys:new Set(), opened:false,
  camp:{phase:'idle',hits:0,t0:0,petrified:false,meteor:null,meteorPiece:null} };
const nodeDist=(n)=>Math.hypot(hero.x-pathX(n.z),hero.z-n.z);
function showDialog(n){ G.dialog=n; G.line=0; paintDialog(); ui.dlg.style.opacity='1'; }
function paintDialog(){ if(!G.dialog)return; const d=DIALOG[G.dialog.id][G.line]; ui.who.textContent=d.who; ui.line.textContent=d.line; }
function advance(){ if(!G.dialog)return; G.line++; if(G.line>=DIALOG[G.dialog.id].length) closeDialog(); else paintDialog(); }
function closeDialog(){ G.dialog=null; ui.dlg.style.opacity='0'; }
function mood(t,sec=1.4){ ui.mood.textContent=t; ui.mood.style.opacity='1'; G.moodT=sec; }
// ---- 开场：一张空白的纸 --------------------------------------------------------
// 世界一开始只有"印好底稿的一张纸"和站在起点的钟离。点一下画面，纸片从主角脚边一圈圈翻起来：
// 翻到哪一张，哪一张才出现在纸上——这就是"纸艺立起来"的那一刻。之后走到哪，前面的纸才陆续立起。
const HINT = TOUCHUI
  ? '按住 ▲ 前行　·　◍ 交谈　·　✦ 彩蛋'
  : 'W / S 沿小路前进后退（A / D 亦可）　·　E 交谈　·　空格 彩蛋 / 天星';
function openWorld(){
  if(G.opened) return;
  const api=window.__papercraft; if(!api || !api.ready) return;
  G.opened=true;
  if(ui.hint){ ui.hint.textContent=HINT; ui.hint.classList.remove('cta'); }
  if(PAD && TOUCHUI){ PAD.classList.add('on'); }                   // 按钮等纸页展开后再出现，开场那一下仍是点画布
  const mp=document.getElementById('map'); if(mp) mp.style.opacity='1';   // 手机开场时把地图收起来，别压住"点击展开"那一行
  if(ui.hint && TOUCHUI) setTimeout(()=>{ if(ui.hint) ui.hint.style.opacity='0'; }, 9000);   // 手上有按钮，提示不必长期占着
  for(const n of NODES){                       // 身边的 NPC 跟着一起亮相
    if(n._up || Math.hypot(n.piece.x-hero.x,n.z-hero.z)>13) continue;
    n._up=true; n.piece.hidden=false;
  }
  for(const p of WORLD){                       // 脚边这一圈随他一起展开
    const d=Math.hypot(p.x-hero.x,p.z-hero.z);
    if(d>13) continue;
    p._up=true; p.hidden=false; api.rise(p,true,0.08+d*0.07);
  }
}
// 取"最近"的那个节点：范围交叠时（营地与街角只差一点），按数组顺序命中前面的会给出错的提示
function near(){ let best=null, bd=1e9; for(const n of NODES){ const d=nodeDist(n); if(d<5.5 && d<bd){ bd=d; best=n; } } return best; }

// 天星：任何时刻、只要站在营地范围里，按空格就能放（不必等挨满三下）
function startStarfall(){
  const st=G.camp;
  if(st.phase==='starfall'||st.phase==='after'||st.phase==='calm') return;
  st.phase='starfall'; st.t0=performance.now()/1000; st.meteor={y:4.8};
  if(!st.meteorPiece){
    const pts=meteorCard();
    st.meteorPiece=H.piece(pts,(P)=>{
      const {box}=P, cx=box.x0+box.w*0.5, cy=box.y0+box.h*0.5;
      // 一块砸下来的烧红岩石：焦黑岩体 + 内部裂缝透出的火光 + 烧红的切边
      P.gradient('#4a3320','#22150a',0.6); P.felt(0.9);
      P.marks('dot',{color:'#120a04',alpha:0.5,size:0.03,density:0.9});
      P.draw((gg)=>{
        gg.strokeStyle='rgba(255,146,52,.9)'; gg.lineWidth=7*P.px; gg.lineCap='round'; gg.lineJoin='round';
        gg.beginPath();
        gg.moveTo(cx-box.w*0.30,cy+box.h*0.22); gg.lineTo(cx-box.w*0.11,cy+box.h*0.03);
        gg.lineTo(cx-box.w*0.17,cy-box.h*0.13);
        gg.moveTo(cx-box.w*0.11,cy+box.h*0.03); gg.lineTo(cx+box.w*0.13,cy+box.h*0.11);
        gg.moveTo(cx+box.w*0.13,cy+box.h*0.11); gg.lineTo(cx+box.w*0.31,cy-box.h*0.02);
        gg.stroke();
        gg.fillStyle='rgba(255,180,95,.85)';   // 裂缝里透出来的一小片熔光
        D2.poly(gg,[[cx-box.w*0.05,cy-box.h*0.02],[cx+box.w*0.03,cy+box.h*0.06],[cx+box.w*0.09,cy-box.h*0.04],[cx+box.w*0.01,cy-box.h*0.10]]);
      });
      P.outline('#ffa03c',{widthPx:2.4,alpha:0.6,misregPx:[0,0]});   // 烧红的切边
      P.innerShade('#0e0703',{alpha:0.5,blurPx:7}); },
      {x:CAMP.piece.x, z:CAMP.z, y:4.8, sharp:true, float:true, ppu:110});
    st.meteorPiece.pending=false; st.meteorPiece.spring.reset(1);
  }
  st.meteorPiece.x=CAMP.piece.x; st.meteorPiece.z=CAMP.z; st.meteorPiece.y=4.8;
  st.meteorPiece.hidden=false;
}
function resetCamp(){
  const st=G.camp;
  if(st.meteorPiece) st.meteorPiece.hidden=true;    // 卡片留着复用，下次再放天星不必重新印
  st.phase='idle'; st.hits=0; st.petrified=false; st.meteor=null;
  CAMP.piece.hidden=false; if(CAMP.statue) CAMP.statue.hidden=true;   // 石像收回，丘丘人回来
  // 不再把丘丘人按平：走远复原时它通常还在画面里，按平再弹起会抖一下；next 进来直接重新挨三下
}

// 一个"按键动作"入口：键盘和屏幕按钮共用同一套逻辑，省得两边写岔
function press(code){
  if(!G.opened){ openWorld(); return; }              // 第一下按键就是"展开纸页"
  if(code==='KeyE'){ if(G.dialog) advance(); else { const n=near(); if(n && n.id!=='camp') showDialog(n); } }
  if(code==='Space'){
    if(G.dialog){ closeDialog(); return; }
    const n=near();
    // 只有营地是"最近的那个节点"时，空格才是天星；否则会站在街角放天星、拿不到温迪的彩蛋
    if(n && n.id==='camp'){ startStarfall(); return; }
    if(n && EGGS[n.id]) EGGS[n.id].run(n);                    // 其他节点：各自的小彩蛋
  }
}
addEventListener('pointerdown',()=>openWorld(),{passive:true});
addEventListener('keydown',(e)=>{
  if(['KeyA','KeyD','KeyW','KeyS','ArrowLeft','ArrowRight','ArrowUp','ArrowDown','KeyE','Space'].includes(e.code)) e.preventDefault();
  G.keys.add(e.code);
  if(e.repeat) return;
  press(e.code);
});
addEventListener('keyup',(e)=>G.keys.delete(e.code));
addEventListener('blur',()=>G.keys.clear());

// ---- 触屏按钮：按住走、点一下交互 -------------------------------------------------
// 用 pointerdown/up 而不是 click：click 要等手指抬起，按住走路就废了。
// 按住时把 code 塞进 G.keys，和键盘按下去完全等价；手指滑出按钮也要松开，否则人会一直走。
if(PAD && TOUCHUI){
  for(const b of PAD.querySelectorAll('[data-hold]')){
    const code=b.dataset.hold;
    const down=(e)=>{ e.preventDefault(); e.stopPropagation(); b.classList.add('hold'); G.keys.add(code); if(!G.opened) openWorld(); };
    const up=(e)=>{ if(e) e.preventDefault(); b.classList.remove('hold'); G.keys.delete(code); };
    b.addEventListener('pointerdown',down);
    b.addEventListener('pointerup',up);
    b.addEventListener('pointercancel',up);
    b.addEventListener('pointerleave',up);
    b.addEventListener('contextmenu',(e)=>e.preventDefault());
  }
  for(const b of PAD.querySelectorAll('[data-tap]')){
    b.addEventListener('pointerdown',(e)=>{ e.preventDefault(); e.stopPropagation(); b.classList.add('hold'); press(b.dataset.tap); });
    const up=()=>b.classList.remove('hold');
    b.addEventListener('pointerup',up); b.addEventListener('pointercancel',up); b.addEventListener('pointerleave',up);
    b.addEventListener('contextmenu',(e)=>e.preventDefault());
  }
  const nxt=ui.dlg.querySelector('.next'); if(nxt) nxt.textContent='◍ 继续 · ✦ 关闭';
}

// 2D harness 没有 onStep，用独立 rAF 驱动互动逻辑（与 harness 自己的渲染循环并行）
function logic(){
  const now=performance.now()/1000, st=G.camp;
  // W/S（兼容 A/D + 方向键）沿弯曲小路前后走：用路径切线喂给 harness 的 steer
  const fwd=G.keys.has('KeyD')||G.keys.has('ArrowRight')||G.keys.has('KeyW')||G.keys.has('ArrowUp');
  const back=G.keys.has('KeyA')||G.keys.has('ArrowLeft')||G.keys.has('KeyS')||G.keys.has('ArrowDown');
  if(fwd||back){
    const dz = fwd ? -1 : 1;
    const z0=hero.z, z1=z0+dz;
    const tx=pathX(z1)-pathX(z0), tz=dz;
    const len=Math.hypot(tx,tz);
    (window.__papercraft&&window.__papercraft.steer)?.(tx/len*0.35,tz/len*0.35);
  } else (window.__papercraft&&window.__papercraft.steer)?.(null);
  // 把主角按在路面上：steer 只是给方向，x 会慢慢漂，这里每帧拉回引路带中心
  hero.x += (pathX(hero.z)-hero.x)*0.3;
  hero.z = Math.min(Z_START+2, Math.max(Z_END-2, hero.z));
  // 镜头跟随主角：2D harness 的 CAM 默认固定，走路只移动角色 → 必须主动 look() 让画面跟过去
  if(!G.freezeCam && window.__papercraft && window.__papercraft.look){
    const cx=G.camX ?? HERO_AT[0], cz=G.camZ ?? HERO_AT[1]; // 从起点开始跟
    const nx=cx+(hero.x-cx)*0.12, nz=cz+(hero.z-cz)*0.12; // 平滑跟随
    window.__papercraft.look(nx,nz,1); G.camX=nx; G.camZ=nz;
  }
  if(G.moodT>0){ G.moodT-=0.016; if(G.moodT<=0) ui.mood.style.opacity='0'; }
  // 纸片按距离弹出/合拢：harness 的 FlapSpring 自带过冲与颤动，直接改目标
  // 判据不再用固定半径，而是看投影到屏幕的位置：只有进到画面中下段才翻起来。
  // 半径 11 那会儿，NPC 是在屏幕最上沿（画面顶端）就站起来了，注意力压根还没落过去。
  const CVH=g.canvas.height, CVW=g.canvas.width;
  if(G.opened){
    for(const p of WORLD){
      if(p._up) continue;
      const [px,py]=proj(p.x,0,p.z);
      if(!(py>CVH*0.30 && py<CVH*1.5 && px>-CVW*0.35 && px<CVW*1.35)) continue;
      p._up=true; p.hidden=false;
      window.__papercraft.rise(p,true,0.02+((p.id*7)%5)*0.04);
    }
  }
  for(const [i,n] of NODES.entries()){
    const d=nodeDist(n);
    // 人比草木更早"发现"你：NPC 进到画面上三分之一就立起来
    const [,ny]=proj(n.piece.x,0,n.z);
    if(!n._up && G.opened && ny>CVH*0.26 && ny<CVH*1.45){ n._up=true; n.piece.hidden=false; }
    const want = (n.id==='camp' && st.petrified) ? 0 : (n._up?1:0);
    if(n.piece.spring.target!==want) n.piece.spring.set(want);
    // NPC 站到路径侧边（主角留在路上），错开避免两人重叠；左右交替
    const side = i%2===0 ? 1 : -1;
    const base = pathX(n.z) + side*3.2;
    // 营地挨打时丘丘人朝主角逼近、发抖
    n.piece.x = (n.id==='camp' && !st.petrified && d<7) ? base + Math.sin(now*17)*0.12 : base;
  }
  updateSparks(now);
  // 区域名
  let name=''; for(const n of NODES) if(nodeDist(n)<7) name=n.name;
  if(name!==G.area){ G.area=name; if(name){ ui.area.textContent=name; ui.area.style.opacity='1'; G.areaT=2.2; } else ui.area.style.opacity='0'; }
  if(G.areaT>0){ G.areaT-=0.016; if(G.areaT<=0) ui.area.style.opacity='0'; }
  // 进度条：当前位置 + 下一个目标
  const prog=Math.max(0,Math.min(1,(Z_START-hero.z)/(Z_START-Z_END)));
  ui.mapFill.style.width=(prog*100)+'%';
  meDot.style.left=(prog*100)+'%';
  const next=NODES.find(n=>n.z<hero.z-1.5);
  ui.mapGoal.textContent = next ? '→ '+next.name : '已到终点';
  ui.mapHere.textContent = name || (prog<0.02?'起点':'途中');
  // ---- 营地战斗 ----
  const dc=nodeDist(CAMP), nNow=near();
  if(dc>8 && st.phase!=='idle') resetCamp();                 // 走远 → 整个营地复原，下次经过可重玩
  // 营地必须是最近节点才开打：否则站在街角（离营地 5 单位）也会被"袭击"，还抢不掉空格彩蛋
  if(nNow && nNow.id==='camp' && dc<6.5 && st.phase==='idle'){ st.phase='fight'; st.hits=0; st.t0=now; }
  if(st.phase==='fight'){
    if(st.hits<3 && now-st.t0>0.5+st.hits*1.15){ st.hits++; mood('……',1.0); }
    if(st.hits>=3) st.phase='ready';
  }
  if(st.phase==='starfall'){
    const k=Math.min(1,(now-st.t0)/1.1);
    if(st.meteorPiece){ st.meteorPiece.y = 4.8*(1-k*k); st.meteorPiece.hidden=false; }
    if(k>=1){
      st.phase='after'; st.t0=now; st.petrified=true;
      if(st.meteorPiece) st.meteorPiece.hidden=true;         // 砸下来了：天星收起
      CAMP.piece.hidden=true; CAMP.statue.hidden=false;      // 丘丘人换成石像
      mood('天动万象！',2.2);
      for(let i=0;i<6;i++) spark(CARD_SCRAP,{x:CAMP.piece.x,z:CAMP.z+1,y0:0.2,dx:(i-3)*1.5,dy:1.6,dz:(i%2?1.4:-1.2),dur:1.2,delay:i*0.04});
    }
  }
  if(st.phase==='after'&&now-st.t0>1.6) st.phase='calm';
  // ---- 提示 ----
  const n=near();
  if(G.dialog){ ui.prompt.style.opacity='0'; }
  else if(n && n.id==='camp' && (st.phase==='idle'||st.phase==='fight'||st.phase==='ready')){
    ui.prompt.textContent = TOUCHUI ? '✦ · 天动万象' : '空格 · 天动万象'; ui.prompt.style.opacity='1';
  }
  else if(n && EGGS[n.id]){
    ui.prompt.textContent = TOUCHUI ? '◍ 交谈　✦ '+EGGS[n.id].label
                                    : 'E · '+n.name+'　空格 · '+EGGS[n.id].label;
    ui.prompt.style.opacity='1';
  }
  else { ui.prompt.style.opacity='0'; }
  requestAnimationFrame(logic);
}
function meteorCard(){
  // 带棱角的岩块（不是规整菱形），掉下来才像"天星"而不是一块招牌
  return P2.shape.fromDrawing((gg)=>{
    D2.poly(gg,[[0.10,3.30],[-0.95,2.10],[-1.30,1.05],[-0.55,0.10],[0.45,0],[1.25,0.95],[1.10,2.20],[0.62,3.05]]);
    D2.poly(gg,[[-0.95,2.10],[-0.30,1.60],[0.30,2.05],[-0.20,2.60]]);
  },{w:2.9,h:3.4,res:120,name:'meteor'});
}

// ---- 10. 启动 -------------------------------------------------------------------
// 开局：纸上还什么都没立起来（连 NPC 都收着），等玩家点第一下 —— 那时世界才从纸里长出来
for(const p of WORLD) p.hidden=true;
for(const n of NODES) n.piece.hidden=true;
window.__dbg = { NODES, hero, G, IMG, CAMP, sparks, EGGS, pathX, startStarfall, resetCamp, K, place, WORLD, openWorld, dressChunk };
H.start();
mark('start');
// UI 全部跟着画布走：画布在宽屏/录制模式下会居中留边，面板还钉在窗口角上就跑到画面外面去了。
// 手机上画布本来就铺满窗口，这一步等于什么都没做。按钮、地图、对话因此始终落在纸页内。
const UIROOT = document.getElementById('ui');
function syncUI(){
  const cv = document.getElementById('c'); if(!UIROOT || !cv) return;
  const r = cv.getBoundingClientRect();
  Object.assign(UIROOT.style, { position:'fixed', inset:'auto', left:r.left+'px', top:r.top+'px',
    width:r.width+'px', height:r.height+'px' });
  // 手机排版按**画布**尺寸判定：竖屏手机 390 宽，横屏手机只有 390 高 —— 两种都得算窄，
  // 否则横过来时两个按钮（各 62px + 间距）会把对话框顶到画面中间去。
  UIROOT.classList.toggle('narrow', r.width < 600 || r.height < 520);
  UIROOT.classList.toggle('short', r.height < 520);     // 横过来的手机：按钮横排、对话再往下压一点
  UIROOT.style.setProperty('--vmin', Math.min(r.width, r.height) + 'px');   // 按钮直径按画布短边走
}
addEventListener('resize', () => requestAnimationFrame(syncUI));
if(window.ResizeObserver) new ResizeObserver(syncUI).observe(document.getElementById('c'));
syncUI();
mark('ui');
if (QS.has('stats')) console.table(STEPS);
// 注意：?capture 模式下 harness 会移除 #hint，这里必须判空，否则启动回调抛错 → 整个交互循环停摆
if(ui.hint) ui.hint.classList.add('cta');
// 手机屏小：开场先不显示旅途面板，等纸页展开再淡进来（否则正好压住 CTA）
if(TOUCHUI){ const mp=document.getElementById('map'); if(mp) mp.style.opacity='0'; }
requestAnimationFrame(logic);
// 开局三步走：① 第一屏已经同步印好、H.start() 也画出了第一帧（幕布还盖着，但底下的画布是完整的）；
// ② 幕布挂着把镜头看到的纵深补满（进度条动起来，人知道它在剪）；③ 撤幕布开始玩，剩下的路在背景里补印。
bootFill().then(()=>{
  window.__playable = Math.round(performance.now()); mark('playable');
  document.getElementById('boot')?.remove();       // 剪纸印完了，把幕布拿掉
  requestAnimationFrame(()=>setTimeout(dressChunk,0));
});
