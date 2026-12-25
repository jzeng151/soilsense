import { cached,DAY_SECONDS } from "../lib/cache";
import { crosscheckJson, crosscheckText } from "./crosscheckHttp";
import type { WeatherEstimate } from "../../engine/weatherCrosscheck";
export function prismStability(end:string,now=new Date()){const cutoff=new Date(now);cutoff.setUTCMonth(cutoff.getUTCMonth()-6);return end<cutoff.toISOString().slice(0,10)?"stable (>6 calendar months old), not immutable/final":"provisional/revisable (within six months)";}
const RPC="https://prism.oregonstate.edu/explorer/dataexplorer/rpc.php";
interface Rpc {errors:unknown;result?:{csv?:string;data?:unknown}}
interface PrismRequest { lat: number; lon: number; start: string; end: string }
const months = new Set("January February March April May June July August September October November December".split(" "));
const validDay = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;

export function parsePrismCsv(csv: string, normals = false, request?: PrismRequest) {
  const lines = csv.trim().split(/\r?\n/).map(line => line.trim());
  const header = lines.indexOf("Date,ppt (mm),tmin (degrees C),tmax (degrees C)");
  if (header < 0) throw new Error("Unverified PRISM schema");
  // Explorer's Norm91m CSV uses a standalone month-period heading. Count it
  // as a Period field so a second, conflicting declaration is still rejected.
  const metadata = lines.slice(0, header).map(line =>
    normals && /^Monthly\s+.+\s+Normals$/i.test(line) ? `Period: ${line}` : line);
  function field(name: string) {
    const matches = metadata.filter(line => line.startsWith(`${name}:`));
    if (matches.length !== 1) throw new Error(`Unverified PRISM ${name}`);
    return matches[0]!.slice(name.length + 1).trim();
  }
  const dataset = field("Dataset");
  if (dataset !== (normals ? "Norm91m" : "AN91d") || field("Spatial resolution") !== "4km" ||
      field("Grid Cell Interpolation") !== "Off" || field("PRISM day definition") !== "24 hours ending at 1200 UTC on the day shown") {
    throw new Error("Unverified PRISM metadata");
  }
  // Explorer echoes the requested point to four decimal places, not a field average.
  const location = field("Location").match(/^Lat:\s*(-?\d+(?:\.\d+)?)\s+Lon:\s*(-?\d+(?:\.\d+)?)(?:\s+Elev:.*)?$/);
  const lat = Number(location?.[1]), lon = Number(location?.[2]);
  if (!location || Math.abs(lat) > 90 || Math.abs(lon) > 180 ||
      (request && (Math.abs(request.lat - lat) > 0.0000500001 || Math.abs(request.lon - lon) > 0.0000500001))) {
    throw new Error("PRISM location mismatch");
  }
  const period = field("Period");
  const [start = "", end = start, extra] = period.split(/\s+-\s+/);
  if (normals ? !/^(?:Monthly )?1991\s*[-–]\s*2020(?: Normals)?$/i.test(period)
    : !validDay(start) || !validDay(end) || start > end || extra !== undefined ||
      (request && (start !== request.start || end !== request.end))) {
    throw new Error("PRISM period mismatch");
  }
  const clean = (v: string) => v.trim() !== "" && Number.isFinite(Number(v)) && Number(v) > -999 ? Number(v) : null;
  const rows: WeatherEstimate[] = [];
  const seen = new Set<string>();
  for (const line of lines.slice(header + 1)) {
    if (!line || (normals && line.startsWith("Annual,"))) continue;
    const cells = line.split(","), date = cells[0]!;
    if (cells.length !== 4 || seen.has(date) || (normals ? !months.has(date) : !validDay(date) || date < start || date > end)) {
      throw new Error("Invalid or duplicate PRISM row");
    }
    seen.add(date);
    const rain = clean(cells[1]!);
    rows.push({ date, rain: rain !== null && rain >= 0 ? rain : null, tmin: clean(cells[2]!), tmax: clean(cells[3]!) });
  }
  if (!rows.length) throw new Error("No PRISM rows");
  return { dataset, rows };
}
export async function getPrism(db:D1Database|undefined,lat:number,lon:number,start:string,end:string,normals=false){
 const params=new URLSearchParams({call:`pp/${normals?"monthly_normals":"daily"}_timeseries`,proc:"gridserv",spares:"4km",interp:"0",stats:"ppt tmin tmax",units:"si",range:normals?"monthly_normals":"daily",lon:String(lon),lat:String(lat),...(normals?{}:{start:start.replaceAll("-",""),end:end.replaceAll("-","")})});
 const {value}=await cached(db,`prism:AN91d:Norm91m:parser-v3:${lat}:${lon}:${normals?"normals":start+":"+end}`,30*DAY_SECONDS,async()=>{
  const raw=await crosscheckJson<Rpc>(RPC,{method:"POST",body:params.toString(),headers:{"Content-Type":"application/x-www-form-urlencoded"}},20000);
  const path=raw.result?.csv;
  if(raw.errors || !path || !/^[A-Za-z0-9]+\/PRISM_[A-Za-z0-9_.-]+\.csv$/.test(path))throw new Error("PRISM point access unavailable");
  const csvUrl="https://prism.oregonstate.edu/explorer/tmp/"+path;
  const csv=await crosscheckText(csvUrl,{},15000);
  const parsed=parsePrismCsv(csv, normals, { lat, lon, start, end });
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(csv));
  return {...parsed,raw,csv,snapshotId:Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join(""),retrievedAt:new Date().toISOString(),source:{url:RPC,request:params.toString(),csvUrl,product:parsed.dataset,resolution:"4 km",interpolation:"off; enclosing cell, not field average",dayBoundary:"24h ending 12:00 UTC on labelled date",units:{rain:normals?"mm/month":"mm/day",temperature:"C"},stability:normals?"1991-2020 normals":prismStability(end),attribution:"PRISM Group, Oregon State University, https://prism.oregonstate.edu",terms:"https://prism.oregonstate.edu/terms/"}};
 });return value;
}