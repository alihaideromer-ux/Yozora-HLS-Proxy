export const MEGAPLAY_LAB_HTML = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#090b10">
<title>Yozora · MegaPlay Lab</title>
<style>
:root{color-scheme:dark;--bg:#090b10;--panel:#11151d;--line:#252c38;--muted:#8e9aaa;--text:#edf2f8;--accent:#9be36d;--bad:#ff7b7b}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:14px/1.5 system-ui,-apple-system,Segoe UI,sans-serif}
main{max-width:1120px;margin:auto;padding:24px 16px 48px}.top{display:flex;justify-content:space-between;gap:16px;align-items:center;margin-bottom:18px}
h1{font-size:21px;margin:0;letter-spacing:-.4px}.sub{color:var(--muted);margin:4px 0 0;font-size:12px}
.pill{border:1px solid var(--line);border-radius:999px;padding:5px 10px;color:var(--accent);font-size:11px;white-space:nowrap}
.layout{display:grid;grid-template-columns:minmax(0,1.7fr) minmax(260px,.8fr);gap:16px}
.panel{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:14px;min-width:0}
.video-wrap{background:#000;border-radius:10px;overflow:hidden;aspect-ratio:16/9;position:relative}
video{width:100%;height:100%;display:block;background:#000}
.controls{display:flex;flex-wrap:wrap;gap:9px;margin-top:12px;align-items:center}
label{display:flex;flex-direction:column;gap:4px;color:var(--muted);font-size:11px;flex:1;min-width:100px}
input,select,button{font:inherit;color:var(--text);background:#0b0f16;border:1px solid var(--line);border-radius:8px;padding:9px;min-width:0}
button{cursor:pointer;background:#d9f5c8;color:#10170d;border:0;font-weight:700;padding:10px 14px}
button.secondary{background:#202733;color:var(--text);border:1px solid var(--line)}
button:disabled{opacity:.5;cursor:wait}
.row{display:flex;gap:8px;align-items:end}.row>*{flex:1;min-width:0}
.status{margin-top:10px;color:var(--muted);font-size:12px;min-height:18px}.status.error{color:var(--bad)}
h2{font-size:13px;margin:0 0 10px}.field{margin-bottom:10px}
.log{height:280px;overflow:auto;background:#090c11;border:1px solid var(--line);border-radius:8px;padding:9px;font:11px/1.55 ui-monospace,SFMono-Regular,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#b7c4d4}
.log .err{color:var(--bad)}.log .ok{color:var(--accent)}
.meta{display:flex;justify-content:space-between;gap:8px;color:var(--muted);font-size:11px;margin:10px 0}
.note{color:var(--muted);font-size:11px;margin-top:12px}
@media(max-width:760px){main{padding:16px 10px 32px}.layout{grid-template-columns:1fr}.log{height:190px}.top{align-items:flex-start}}
</style>
</head>
<body>
<main>
<header class="top"><div><h1>Yozora / MegaPlay Lab</h1><p class="sub">Isolated staging player · HLS.js diagnostics</p></div><span class="pill">STAGING ONLY</span></header>
<div class="layout">
<section class="panel">
<div class="video-wrap"><video id="video" controls playsinline crossorigin="anonymous"></video></div>
<div class="meta"><span id="streamState">No stream loaded</span><span id="timeState">00:00 / 00:00</span></div>
<div class="controls">
<label>Quality<select id="quality"><option value="-1">Auto</option></select></label>
<label>Playback speed<select id="speed"><option>0.5</option><option>0.75</option><option selected>1</option><option>1.25</option><option>1.5</option><option>1.75</option><option>2</option></select></label>
<label>Subtitle<select id="subtitle"><option value="-1">Off</option></select></label>
</div>
<div class="controls"><button id="load">Resolve & play</button><button id="retry" class="secondary" disabled>Retry playback</button><button id="clear" class="secondary">Clear log</button></div>
<div id="status" class="status">Ready. Default test title is prefilled.</div>
<p class="note">Use the video timeline to seek. Quality and subtitle options populate after the HLS manifest loads.</p>
</section>
<aside class="panel">
<h2>Source settings</h2>
<div class="field"><label>Title<input id="title" value="The Exiled Heavy Knight Knows How to Game the System" autocomplete="off"></label></div>
<div class="row">
<label>MAL ID<input id="malId" type="number" value="59741" inputmode="numeric"></label>
<label>Episode<input id="episode" type="number" min="1" value="1" inputmode="numeric"></label>
</div>
<div class="row" style="margin-top:10px">
<label>Audio type<select id="type"><option value="sub">Sub</option><option value="dub">Dub</option></select></label>
<label>Provider<select disabled><option>MegaPlay</option></select></label>
</div>
<h2 style="margin-top:20px">Playback diagnostics</h2>
<div class="log" id="log" aria-live="polite">[ready] Lab initialized.\n</div>
</aside>
</div>
</main>
<script src="https://cdn.jsdelivr.net/npm/hls.js@1.5.15/dist/hls.min.js"></script>
<script>
(function(){
"use strict";
var BASE=location.origin, video=document.getElementById("video"), hls=null, currentSource=null, externalTracks=[];
var $=function(id){return document.getElementById(id);};
function log(message,kind){var el=$("log"),line=document.createElement("div");line.className=kind||"";line.textContent="["+new Date().toLocaleTimeString()+"] "+message;el.appendChild(line);el.scrollTop=el.scrollHeight;}
function status(message,isError){$("status").textContent=message;$("status").className="status"+(isError?" error":"");}
function fmt(n){if(!isFinite(n)||n<0)return "00:00";var m=Math.floor(n/60),s=Math.floor(n%60);return (m<10?"0":"")+m+":"+(s<10?"0":"")+s;}
function resetPlayer(){if(hls){hls.destroy();hls=null;}video.pause();video.removeAttribute("src");video.querySelectorAll("track").forEach(function(t){t.remove();});video.load();$("quality").innerHTML='<option value="-1">Auto</option>';$("subtitle").innerHTML='<option value="-1">Off</option>';externalTracks=[];}
function proxyUrl(url,referer){return BASE+"/proxy/stream?url="+encodeURIComponent(url)+(referer?"&referer="+encodeURIComponent(referer):"");}
function addExternalSubtitles(items,referer){(items||[]).forEach(function(item,index){if(!item.url)return;var track=document.createElement("track");track.kind="subtitles";track.label=item.label||("Subtitle "+(index+1));track.srclang=(item.label||"en").toLowerCase().indexOf("english")>=0?"en":"und";track.src=proxyUrl(item.url,referer);video.appendChild(track);var option=document.createElement("option");option.value="ext:"+index;option.textContent=track.label+" (external)";$("subtitle").appendChild(option);externalTracks.push(track);});}
function configureHls(source,referer){
resetPlayer();currentSource={source:source,referer:referer};addExternalSubtitles(source.subtitles||[],referer);
if(window.Hls&&Hls.isSupported()){
hls=new Hls({enableWorker:true,lowLatencyMode:false,backBufferLength:30,capLevelToPlayerSize:true});
hls.on(Hls.Events.MEDIA_ATTACHED,function(){log("Media attached; loading proxied HLS manifest.");hls.loadSource(proxyUrl(source.url,referer));});
hls.on(Hls.Events.MANIFEST_PARSED,function(event,data){log("Manifest parsed · "+data.levels.length+" quality level(s).","ok");var q=$("quality");data.levels.forEach(function(level,index){var opt=document.createElement("option");opt.value=String(index);opt.textContent=(level.height?level.height+"p":Math.round(level.bitrate/1000)+" kbps");q.appendChild(opt);});$("streamState").textContent="Manifest loaded";$("retry").disabled=false;status("Manifest loaded. Playback should start automatically.");video.play().catch(function(e){log("Autoplay was blocked: "+e.message);status("Tap Play on the video to begin.");});});
hls.on(Hls.Events.LEVEL_SWITCHED,function(event,data){var level=hls.levels[data.level];$("streamState").textContent="Playing · "+(level&&level.height?level.height+"p":"level "+data.level);});
hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED,function(event,data){data.subtitleTracks.forEach(function(track,index){var opt=document.createElement("option");opt.value="hls:"+index;opt.textContent=(track.name||track.lang||("Track "+(index+1)))+" (HLS)";$("subtitle").appendChild(opt);});});
hls.on(Hls.Events.ERROR,function(event,data){var message="HLS "+data.type+" / "+data.details+(data.response&&data.response.code?" · HTTP "+data.response.code:"");log(message,data.fatal?"err":"");if(data.fatal){status(message,true);if(data.type===Hls.ErrorTypes.NETWORK_ERROR){log("Attempting network recovery.");hls.startLoad();}else if(data.type===Hls.ErrorTypes.MEDIA_ERROR){log("Attempting media recovery.");hls.recoverMediaError();}else{$("streamState").textContent="Fatal playback error";}}});
hls.attachMedia(video);
}else if(video.canPlayType("application/vnd.apple.mpegurl")){
video.src=proxyUrl(source.url,referer);video.addEventListener("loadedmetadata",function(){video.play().catch(function(){});},{once:true});$("retry").disabled=false;status("Using native HLS playback. Quality selection may be browser-managed.");
}else{status("This browser does not support HLS playback.",true);log("HLS.js and native HLS are unavailable.","err");}
}
$("load").addEventListener("click",async function(){var malId=$("malId").value,ep=$("episode").value,type=$("type").value;if(!malId||!ep||Number(ep)<1){status("Enter a valid MAL ID and episode.",true);return;}$("load").disabled=true;resetPlayer();status("Resolving MegaPlay source…");log("Requesting MegaPlay · MAL "+malId+" · episode "+ep+" · "+type.toUpperCase());try{var endpoint=BASE+"/provider/megaplay?malId="+encodeURIComponent(malId)+"&ep="+encodeURIComponent(ep)+"&type="+encodeURIComponent(type);var response=await fetch(endpoint);var payload=await response.json();if(!response.ok||!payload.sources||!payload.sources.length)throw new Error(payload.error||"No playable MegaPlay source returned");var source=payload.sources[0];log("Source resolved · "+(source.provider||"MegaPlay")+" · "+(source.subtitles||[]).length+" external subtitle(s).","ok");configureHls(source,source.referer||"https://megaplay.buzz/");}catch(error){status(error.message,true);log("Resolve failed · "+error.message,"err");}finally{$("load").disabled=false;}});
$("retry").addEventListener("click",function(){if(currentSource){log("Retrying current source.");configureHls(currentSource.source,currentSource.referer);}});
$("clear").addEventListener("click",function(){$("log").textContent="";log("Log cleared.");});
$("quality").addEventListener("change",function(){if(hls)hls.currentLevel=Number(this.value);});
$("speed").addEventListener("change",function(){video.playbackRate=Number(this.value);log("Playback speed set to "+this.value+"x.");});
$("subtitle").addEventListener("change",function(){var value=this.value;if(value.indexOf("hls:")===0&&hls){hls.subtitleTrack=Number(value.slice(4));hls.subtitleDisplay=true;video.textTracks.forEach(function(t){t.mode="showing";});}else if(value.indexOf("ext:")===0){if(hls){hls.subtitleTrack=-1;hls.subtitleDisplay=false;}externalTracks.forEach(function(t,i){t.track.mode=i===Number(value.slice(4))?"showing":"disabled";});}else{if(hls){hls.subtitleTrack=-1;hls.subtitleDisplay=false;}externalTracks.forEach(function(t){t.track.mode="disabled";});}log("Subtitle selection: "+(value===" -1"||value==="-1"?"Off":this.options[this.selectedIndex].text));});
video.addEventListener("timeupdate",function(){$("timeState").textContent=fmt(video.currentTime)+" / "+fmt(video.duration);});
video.addEventListener("seeking",function(){log("Seek requested · "+fmt(video.currentTime));});
video.addEventListener("seeked",function(){log("Seek completed · "+fmt(video.currentTime),"ok");});
video.addEventListener("playing",function(){log("Video playing · "+fmt(video.currentTime),"ok");$("streamState").textContent="Playing";});
video.addEventListener("waiting",function(){log("Video waiting for data.");});
video.addEventListener("error",function(){if(video.error){log("Media element error · code "+video.error.code,"err");}});
log("Ready · staging Worker "+BASE);
})();
</script>
</body></html>`;