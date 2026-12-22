import { leafletCSS, leafletJS, leafletLicense } from "./capture.bundle.ts";
import { type Coordinates, indiaPoint } from "./location.ts";
import { mock } from "./mock-origin.ts";
import { themes } from "./tokens.ts";

export function mapPage(
  initial: Coordinates | undefined,
  scheme: keyof typeof themes,
  reduced: boolean,
) {
  const c = themes[scheme];
  const start = indiaPoint(initial);
  return `<!doctype html><html lang="en"><head>
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${mock ?? "https://tile.openstreetmap.org"} data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<style>${leafletCSS}
body{margin:0;font:13px system-ui;color:${c.ivory};background:${c.raised}}
#map{position:absolute;inset:0;background:${c.raised}}
.leaflet-tile-pane{filter:${scheme === "dark" ? "invert(1) hue-rotate(180deg) saturate(.65) brightness(1.18)" : "saturate(.75)"}}
.leaflet-control-zoom a{width:42px!important;height:42px!important;line-height:42px!important;background:${c.surface};color:${c.ivory}}
.leaflet-bar{border:0!important;overflow:hidden;border-radius:16px!important;box-shadow:0 2px 10px #0003}
#pin,#spot{pointer-events:none;position:absolute;z-index:900;left:50%;top:50%}
#pin{width:44px;height:56px;margin:-56px 0 0 -22px;filter:drop-shadow(0 3px 4px #0004);transition:transform ${reduced ? 0 : 160}ms ease-out}
#spot{width:18px;height:7px;border-radius:100%;background:#0006;margin:-3px 0 0 -9px}
.moving #pin{transform:translateY(-10px)}
#notice,footer{position:absolute;z-index:950;background:${c.surface};padding:3px 6px}
#notice{top:12px;left:12px;right:70px;border-radius:8px}
footer{bottom:0;right:0;font-size:11px}
</style></head><body>
<div id="map" role="region" aria-label="Delivery map. Drag to move the pin, or use search."></div>
<div id="spot"></div><svg id="pin" aria-hidden="true" viewBox="0 0 44 56"><path fill="${c.green}" stroke="${c.onGreen}" stroke-width="2" d="M22 54C19 50 2 33 2 22a20 20 0 1 1 40 0C42 33 25 50 22 54Z"/><circle cx="22" cy="22" r="8" fill="${c.onGreen}"/></svg>
<div id="notice" role="status" hidden>Map tiles unavailable. Search or enter your address manually.</div>
<footer>© OpenStreetMap contributors</footer>
<!-- ${leafletLicense} -->
<script>${leafletJS}
</script>
<script>
const map=L.map("map",{zoomControl:false,attributionControl:false,trackResize:false,minZoom:4,maxZoom:19,maxBounds:[[6,68],[38,98]],maxBoundsViscosity:1,zoomAnimation:false,inertia: ${!reduced},inertiaMaxSpeed:1200});
map.setView(${JSON.stringify(start ? [start.latitude, start.longitude] : [22, 80])},${start ? 16 : 5});
L.control.zoom({position:"topright"}).addTo(map);
const notice=document.getElementById("notice");
L.tileLayer("${mock ? `${mock}/tile` : "https://tile.openstreetmap.org"}/{z}/{x}/{y}.png",{noWrap:true,updateWhenIdle:true,keepBuffer:1,maxZoom:19})
 .on("tileerror",()=>notice.hidden=false).on("tileload",()=>notice.hidden=true).addTo(map);
function settle(){
 document.body.classList.remove("moving");
 const {lat,lng}=map.getCenter();
 window.ReactNativeWebView.postMessage(JSON.stringify({lat,lng}));
}
let resizing=false;
map.on("movestart",()=>document.body.classList.add("moving")).on("moveend",()=>{if(!resizing)settle()});
window.movePin=(lat,lng)=>map.setView([lat,lng],16,{animate:false});
window.addEventListener("resize",()=>{
 resizing=true;
 map.invalidateSize({pan:true,animate:false});
 resizing=false;
 document.body.classList.remove("moving");
});
</script></body></html>`;
}
