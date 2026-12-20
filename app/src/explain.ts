// SPDX-License-Identifier: AGPL-3.0-only
import maplibregl from "maplibre-gl";
import { getLang } from "./i18n";

const sites = [
  { id:"pomalaa", name:"Pomalaa", lat:-4.19, lon:121.65, dataset:"02-nikel-laterit", idLabel:"nikel", enLabel:"nickel" },
  { id:"pongkor", name:"Pongkor", lat:-6.68, lon:106.53, dataset:"01-emas-epitermal", idLabel:"emas", enLabel:"gold" },
  { id:"toboali", name:"Toboali", lat:-3.11, lon:106.51, dataset:"03-timah-placer", idLabel:"timah aluvial", enLabel:"alluvial tin" },
  { id:"sangatta", name:"Sangatta", lat:.54, lon:117.57 },
  { id:"tayan", name:"Tayan", lat:0, lon:110.2 },
];

export function showExplainSite(map:maplibregl.Map, layers:()=>string[]) {
  const site=sites.find(s=>s.id===new URLSearchParams(location.search).get("site"));
  if (!site) return;
  const point:[number,number]=[site.lon,site.lat];
  const card=document.createElement("div");
  card.className="explain-site";
  const title=document.createElement("strong"), unit=document.createElement("p");
  title.textContent=site.name+" · Orebit Explain";
  card.append(title,unit);
  const link=document.createElement("a");
  if(site.dataset && ["1","local"].includes(import.meta.env.VITE_EXPLAIN_PRACTICE)){
    const local=import.meta.env.VITE_EXPLAIN_PRACTICE==="local" && location.hostname==="127.0.0.1";
    const url=new URL(local?"http://127.0.0.1:8765/GeoSuite.html":"https://geosuite.orebit.id/GeoSuite.html");
    url.searchParams.set("site",site.id);
    url.searchParams.set("dataset",site.dataset);
    link.href=url.href;
    link.target="_blank";
    link.rel="noopener noreferrer";
    card.append(link);
  }
  const popup=new maplibregl.Popup({offset:31,closeOnClick:true,focusAfterOpen:false,maxWidth:"238px"}).setDOMContent(card);
  const marker=new maplibregl.Marker({color:"#087e73"}).setLngLat(point).setPopup(popup).addTo(map);
  marker.getElement().setAttribute("aria-label",site.name);
  const update=()=>{
    const id=getLang()==="id";
    if(link.href){
      const url=new URL(link.href);
      url.searchParams.set("lang",getLang());
      link.href=url.href;
      link.textContent=id?"Coba estimasi "+site.idLabel+" · data sintetis ↗":"Estimate "+site.enLabel+" · synthetic data ↗";
    }
    const active=layers();
    const f=active.length && map.getBounds().contains(point) ? map.queryRenderedFeatures(map.project(point),{layers:active})[0] : null;
    const p=f?.properties;
    const name=p?.formation || p?.strat_name || p?.name_orig || p?.name;
    unit.textContent=name ? String(name)+(p?.symbol?" ("+p.symbol+")":"")+" · "+(id?"peta regional":"regional map")
      : id?"Satuan belum teridentifikasi pada titik ini.":"No unit identified at this point.";
  };
  popup.on("open",update);
  document.getElementById("langBtn")?.addEventListener("click",update);
  map.on("idle",()=>{if(popup.isOpen())update();});
  if(map.getBounds().contains(point))marker.togglePopup();
}
