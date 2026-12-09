
const $=id=>document.getElementById(id), SERVICE=0x1826, CP=0x2AD9, TD=0x2ACD, SR=0x2AD4, MS=0x2ADA;
// Yesoul W2 family uses a non-standard FTMS speed scale documented by the working W2 remote.
const SPEED_RES=0.006, MPH_PER_KMH=0.621371, PRESETS=[1.0,1.5,2.0,2.5,3.0,3.5,0.5,3.8];
let device=null,server=null,cp=null,dataChar=null,rangeChar=null,machineChar=null,connected=false,running=false,targetKmh=1.0/MPH_PER_KMH,minKmh=.3,maxKmh=6.0,stepKmh=.1,sessionStart=0,elapsed=0,distanceMi=0,steps=null,kcal=null,sessionTimer=null,lastDataAt=0,lastStage="idle",logs=[];
function log(s){logs.unshift(new Date().toLocaleTimeString()+"  "+s);logs=logs.slice(0,70);$('log').textContent=logs.join('\n')}
function setStatus(s,on=false){$('status').textContent=s;$('status').classList.toggle('on',on)}
function mph(kmh){return kmh*MPH_PER_KMH} function ble(kmh){return Math.round(kmh/SPEED_RES)}
function updateSpeed(kmh){if(Number.isFinite(kmh))$('speed').innerHTML=mph(kmh).toFixed(1)+' <span class="unit">MPH</span>'}
function updateStats(){const sec=elapsed+(running&&sessionStart?Math.floor((Date.now()-sessionStart)/1000):0);$('time').textContent=String(Math.floor(sec/60)).padStart(2,'0')+':'+String(sec%60).padStart(2,'0');$('distance').textContent=distanceMi.toFixed(2)+' mi';$('steps').textContent=steps==null?'—':steps.toLocaleString();$('calories').textContent=kcal==null?'—':Math.round(kcal)+' kcal';$('runState').textContent=running?'Walking':'Idle'}
function setRunning(v){if(v&&!running)sessionStart=Date.now();if(!v&&running){elapsed+=Math.floor((Date.now()-sessionStart)/1000);sessionStart=0;saveSession()}running=v;updateStats()}
function renderPresets(){ $('presets').innerHTML=PRESETS.map(n=>`<button class="preset" data-speed="${n}">${n.toFixed(1)}<small>MPH</small></button>`).join('');document.querySelectorAll('[data-speed]').forEach(b=>b.addEventListener('click',()=>setPreset(Number(b.dataset.speed)))) }
async function connect(){
 if(!navigator.bluetooth){alert('This browser does not support Web Bluetooth. On iPhone use Bluefy.');return}
 $('connectBtn').disabled=true;device=null;server=null;cp=null;dataChar=null;rangeChar=null;connected=false;setStatus('Opening picker…');
 let stage='device picker';lastStage=stage;
 try{
  log('Opening Bluetooth device picker for YESOUL/YS devices');
  device=await navigator.bluetooth.requestDevice({filters:[{namePrefix:'YS'},{namePrefix:'Yesoul'}],optionalServices:[SERVICE,0xFFF0,0xFFF1,0xFFF2,0x180A,0x1800]});
  if(!device){throw new Error('Bluefy closed the picker without returning a selected device')}
  log('Selected BLE device: '+(device.name||'(unnamed)'));
  stage='GATT connection';lastStage=stage;setStatus('Connecting…');
  device.addEventListener('gattserverdisconnected',disconnected);
  if(!device.gatt){throw new Error('The selected device does not expose a GATT server')}
  server=await device.gatt.connect();
  stage='FTMS service discovery';lastStage=stage;log('Connected to GATT; looking for FTMS service 1826');
  $('deviceName').textContent=device.name||'YESOUL treadmill';
  const svc=await server.getPrimaryService(SERVICE);
  stage='FTMS characteristic setup';lastStage=stage;
  cp=await svc.getCharacteristic(CP);await cp.startNotifications();cp.addEventListener('characteristicvaluechanged',onControlResponse);
  dataChar=await svc.getCharacteristic(TD);await dataChar.startNotifications();dataChar.addEventListener('characteristicvaluechanged',onData);
  try{rangeChar=await svc.getCharacteristic(SR);const r=await rangeChar.readValue();minKmh=r.getUint16(0,true)*SPEED_RES;maxKmh=r.getUint16(2,true)*SPEED_RES;stepKmh=Math.max(.1,r.getUint16(4,true)*SPEED_RES);log(`Speed range reported: ${mph(minKmh).toFixed(1)}–${mph(maxKmh).toFixed(1)} mph`)}catch(e){log('Speed range unavailable; using conservative W2 range 0.2–3.7 mph')}
  try{machineChar=await svc.getCharacteristic(MS);await machineChar.startNotifications();machineChar.addEventListener('characteristicvaluechanged',e=>{const x=e.target.value.getUint8(0);if(x===4)setRunning(true);if(x===2||x===3)setRunning(false);log('Machine status 0x'+x.toString(16))})}catch(e){log('Machine status characteristic unavailable')}
  connected=true;setStatus('Connected',true);$('connectBtn').textContent='Connected · '+(device.name||'YESOUL');$('connectBtn').disabled=true;['startBtn','stopBtn','quickStop','slower','faster'].forEach(id=>$(id).disabled=false);$('diagText').textContent='FTMS service connected. Control Point and Treadmill Data notifications are active.';log('Connected to '+device.name);
  stage='FTMS control request';lastStage=stage;log('Requesting FTMS control (0x00)');await write([0x00],'Request Control');updateStats();
 }catch(e){
  const name=e&&e.name?e.name:'';const message=e&&e.message?e.message:String(e);const code=e&&e.code!==undefined?' (code '+e.code+')':'';
  const detail=(name?name+': ':'')+message+code;
  if(stage==='device picker'&&!device){log('Picker ended before a device was selected: '+detail+'; GATT was not attempted.');setStatus('No device selected');$('diagText').textContent='The picker did not return a selected device, so no treadmill connection was attempted. Select YS_W2PRO_01231 in the Bluefy picker. If Bluefy still returns numeric error 2 after you tap it, the failure is in the picker/browser request; the code cannot identify what that undocumented number means.';alert('No device was selected. In Bluefy, tap YS_W2PRO_01231 in the picker. If tapping it returns error 2 again, send the dashboard log; no GATT connection was attempted.');}
  else{log('Failure during '+stage+': '+detail);setStatus(stage==='GATT connection'?'GATT connection failed':'Connection setup failed');$('diagText').textContent='Failure at '+stage+': '+detail;$('connectBtn').disabled=false;alert('W2 connection failed during '+stage+': '+detail+'\n\nOpen Dashboard → Connection diagnostics and send the log.');}
  if(server&&server.connected){try{server.disconnect()}catch(_){}}
  server=null;cp=null;dataChar=null;rangeChar=null;connected=false;lastStage=stage;
  if(stage==='device picker'||!device){$('connectBtn').disabled=false}
 }
}async function write(bytes,label){if(!cp||!connected){alert('Connect to the treadmill first.');return false}try{log('→ '+bytes.map(x=>x.toString(16).padStart(2,'0')).join(' ')+' · '+label);await cp.writeValue(new Uint8Array(bytes));return true}catch(e){log('Write failed: '+e.message);alert('Bluetooth command failed: '+e.message);return false}}
function onControlResponse(e){const v=e.target.value,b=Array.from({length:v.byteLength},(_,i)=>v.getUint8(i));log('← '+b.map(x=>x.toString(16).padStart(2,'0')).join(' '));if(b[0]===0x80){const names={1:'Success',2:'Not supported',3:'Invalid parameter',4:'Operation failed',5:'Not permitted'};log('Command response: '+(names[b[2]]||b[2]));}}
async function setSpeed(kmh){targetKmh=Math.max(minKmh,Math.min(maxKmh,kmh));updateSpeed(targetKmh);const n=ble(targetKmh),lo=n&255,hi=n>>8&255;return write([0x02,lo,hi],`Set speed ${mph(targetKmh).toFixed(1)} mph`)}
async function setPreset(mphValue){const k=mphValue/MPH_PER_KMH;if(!running){await write([0x07],'Start');setRunning(true);await new Promise(r=>setTimeout(r,1000))}await setSpeed(k);await new Promise(r=>setTimeout(r,450));await setSpeed(k)}
$('startBtn').onclick=async()=>{if(!connected)return;await write([0x07],'Start');setRunning(true);await new Promise(r=>setTimeout(r,900));await setSpeed(targetKmh)};
async function stop(){if(!connected)return;await write([0x08,0x01],'Stop');setRunning(false)}$('stopBtn').onclick=stop;$('quickStop').onclick=stop;
$('slower').onclick=()=>setSpeed(targetKmh-stepKmh);$('faster').onclick=()=>setSpeed(targetKmh+stepKmh);
function onData(e){const v=e.target.value;if(v.byteLength<4)return;lastDataAt=Date.now();const flags=v.getUint16(0,true);let o=2;const has=(bit)=>!!(flags&(1<<bit));if(!has(0)){const raw=v.getUint16(o,true);updateSpeed(raw*SPEED_RES);targetKmh=raw*SPEED_RES;o+=2}if(has(1))o+=2;if(has(2)&&o+3<=v.byteLength){const d=v.getUint8(o)|(v.getUint8(o+1)<<8)|(v.getUint8(o+2)<<16);distanceMi=d/1609.344; o+=3}if(has(3)&&o+4<=v.byteLength){const incline=v.getInt16(o,true)/10;$('incline').textContent=incline.toFixed(1)+'%';$('inclineStatus').textContent='Reading available';o+=4}if(has(4))o+=4;if(has(5))o+=1;if(has(6))o+=1;if(has(7)&&o+5<=v.byteLength){kcal=v.getUint16(o,true);o+=5}if(has(8))o+=1;if(has(9))o+=1;if(has(10)&&o+2<=v.byteLength){elapsed=v.getUint16(o,true);o+=2}if(has(13)&&o+3<=v.byteLength){steps=v.getUint16(o,true);o+=3}$('runState').textContent=running?'Walking':'Connected';updateStats()}
function disconnected(){connected=false;running=false;cp=null;dataChar=null;server=null;setStatus('Disconnected');$('connectBtn').disabled=false;$('connectBtn').textContent='Reconnect to treadmill';['startBtn','stopBtn','quickStop','slower','faster'].forEach(id=>$(id).disabled=true);log('Bluetooth disconnected')}
function saveSession(){if(elapsed<20&&distanceMi<.01)return;const arr=JSON.parse(localStorage.getItem('w2_sessions')||'[]');arr.unshift({date:new Date().toISOString(),seconds:elapsed,distance:distanceMi,steps,calories:kcal});localStorage.setItem('w2_sessions',JSON.stringify(arr.slice(0,50)));renderHistory()}
function renderHistory(){const a=JSON.parse(localStorage.getItem('w2_sessions')||'[]');$('historyList').innerHTML=a.length?a.map(x=>`<div class="historyitem"><b>${new Date(x.date).toLocaleString()}</b><br>${Math.floor(x.seconds/60)} min · ${x.distance.toFixed(2)} mi · ${x.steps==null?'steps n/a':x.steps+' steps'} · ${x.calories==null?'calories n/a':Math.round(x.calories)+' kcal'}</div>`).join(''):'No saved workouts yet.'}
$('clearHistory').onclick=()=>{if(confirm('Clear all saved workout history?')){localStorage.removeItem('w2_sessions');renderHistory()}};$('connectBtn').onclick=connect;$('refreshDiag').onclick=()=>log(`connected=${connected}; treadmillData=${!!dataChar}; controlPoint=${!!cp}; selected=${device?.name||'none'}; lastStage=${lastStage}; lastData=${lastDataAt?new Date(lastDataAt).toLocaleTimeString():'none'}`);
document.querySelectorAll('.tab').forEach(b=>b.onclick=()=>{document.querySelectorAll('.tab').forEach(x=>x.classList.toggle('active',x===b));document.querySelectorAll('.view').forEach(x=>x.classList.toggle('active',x.id===b.dataset.view))});renderPresets();renderHistory();updateStats();setInterval(updateStats,1000);
if('serviceWorker'in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(()=>{}));





