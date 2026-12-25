// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { LanguageProvider, LANGUAGE_STORAGE_KEY } from '../i18n';
import { ExplorePage } from './ExplorePage';
vi.mock('../App',()=>({App:({initialField}:{initialField?:{id:string}})=>createElement('div',{'data-testid':'planner-inputs','data-field':initialField?.id ?? 'point'},'Planner inputs')}));
vi.mock('../components/explore/ExploreMap',()=>({ExploreMap:({fields = [],onSelect}:{fields?:{id:string}[];onSelect:(field:{id:string})=>void})=>createElement('div',{'data-testid':'map'},fields.map(f=>createElement('button',{key:f.id,className:'mock-field',onClick:()=>onSelect(f)},f.id)))}));
vi.mock('../components/assistant/FieldAssistantPanel',()=>({FieldAssistantPanel:({context,displayLabel}:{context:{label:string};displayLabel?:string})=>createElement('div',{'data-testid':'assistant','data-context-label':context.label},displayLabel ?? context.label)}));
Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
afterEach(()=>{vi.unstubAllGlobals();localStorage.clear();window.location.hash='';});
it.each(['en','es'] as const)('renders the ZIP entry and labeled map controls in %s',async language=>{
  localStorage.setItem(LANGUAGE_STORAGE_KEY,language);
  const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
  const el=document.createElement('div');document.body.append(el);const root=createRoot(el);
  try{
    await act(async()=>root.render(createElement(LanguageProvider,null,createElement(ExplorePage))));
    expect(el.querySelector('h2')?.textContent).toBe(language==='es'?'¿Cuál es tu código postal?':"What's your ZIP code?");
    expect(el.querySelector('input')?.getAttribute('inputmode')).toBe('numeric');
    expect(el.querySelector('.explore-sky-credit a')?.textContent).toBe('ESO/S. Brunier');
    expect(el.querySelector('.explore-sky-credit a')?.getAttribute('href')).toBe('https://www.eso.org/public/images/eso0932a/');
    expect(el.querySelector('.explore-sky-credit a[href="https://creativecommons.org/licenses/by/4.0/"]')).not.toBeNull();
    expect(el.querySelector('button[aria-label="'+(language==='es'?'Acercar':'Zoom in')+'"]')).not.toBeNull();
    await act(async()=>el.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
    expect(fetcher).not.toHaveBeenCalled();
    expect(el.querySelector('[role="status"]')?.textContent).toContain(language==='es'?'cinco dígitos':'five-digit');
  }finally{await act(async()=>root.unmount());el.remove();}
});
const finney = '#/explore?lat=38.1095&lon=-100.706&label=Finney';
const fields = [
  {id:'one',name:'Field one',centroid:{lat:38.1,lon:-100.7},areaAcres:40},
  {id:'two',name:'Field two',centroid:{lat:38.2,lon:-100.8},areaAcres:60},
];
it('reports a failed ZIP inside Change location and clears the error on edit or cancel', async () => {
  window.location.hash = finney;
  const fetcher = vi.fn(async (url: string) => {
    if (url === '/api/explore/zip/00000') return new Response(null, { status: 404 });
    if (url === '/api/explore/zip/50010') return Response.json({ zip: '50010', place: 'Ames', state: 'IA', lat: 42.03, lon: -93.62 });
    return Response.json({ fields: [], enabled: false });
  });
  vi.stubGlobal('fetch', fetcher);
  const el = document.createElement('div'); document.body.append(el);
  const root = createRoot(el);
  const fill = (value: string) => act(async () => {
    const input = el.querySelector('dialog input')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const submit = () => act(async () => el.querySelector<HTMLButtonElement>('dialog button[type="submit"]')!.click());
  try {
    await act(async () => root.render(createElement(LanguageProvider, null, createElement(ExplorePage))));
    const chip = el.querySelector<HTMLButtonElement>('.explore-location-chip')!;
    await act(async () => chip.click());
    const dialog = el.querySelector('dialog[open]')!;
    expect(dialog.getAttribute('aria-label')).toBe('Change location');
    const input = dialog.querySelector('input')!;
    expect(document.activeElement).toBe(input);
    await fill('00000');
    await submit();
    expect(fetcher).toHaveBeenCalledWith('/api/explore/zip/00000');
    const error = 'ZIP lookup unavailable. Please try again.';
    expect(dialog.querySelector('[role="status"]')?.textContent).toBe(error);
    expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toBe(error);
    expect(window.location.hash).toBe(finney);
    await fill('500');
    expect(el.textContent).not.toContain(error);
    await fill('00000');
    await submit();
    expect(dialog.textContent).toContain(error);
    await act(async () => el.querySelector<HTMLButtonElement>('dialog > button')!.click());
    expect(document.activeElement).toBe(chip);
    expect(el.textContent).not.toContain(error);
    await act(async () => chip.click());
    expect(el.textContent).not.toContain(error);
    await fill('50010');
    await submit();
    expect(el.querySelector('dialog')).toBeNull();
    expect(chip.textContent).toContain('Ames, IA · 50010');
    expect(window.location.hash).toContain('zip=50010');
  } finally { await act(async () => root.unmount()); el.remove(); }
});
it.each([
  ['map', 'success'], ['map', 'denial'],
  ['Layers', 'success'], ['Layers', 'denial'],
  ['Field to plan', 'success'], ['Field to plan', 'denial'],
])('keeps the %s selection after late GPS %s and allows a fresh private retry', async (picker, outcome) => {
  window.location.hash = finney;
  const getCurrentPosition = vi.fn();
  vi.stubGlobal('navigator', { geolocation: { getCurrentPosition } });
  vi.stubGlobal('fetch', async (url: string) => Response.json(url.startsWith('/api/fields?') ? { fields } : { enabled: false }));
  const el = document.createElement('div'); document.body.append(el);
  const root = createRoot(el);
  const position = { coords: { latitude: 42.03, longitude: -93.62 } };
  const target = () => el.querySelector('[data-testid="planner-inputs"]')?.getAttribute('data-field');
  try {
    await act(async () => root.render(createElement(LanguageProvider, null, createElement(ExplorePage))));
    const locate = el.querySelector<HTMLButtonElement>('button[aria-label="Use my location"]')!;
    const mapFields = el.querySelectorAll<HTMLButtonElement>('.mock-field');
    if (picker === 'Field to plan') {
      await act(async () => mapFields[0]!.click());
      await act(async () => mapFields[1]!.click());
    }
    await act(async () => locate.click());
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(el.textContent).toContain('Finding your location');
    if (picker === 'map') {
      await act(async () => mapFields[1]!.click());
    } else {
      if (picker === 'Layers') await act(async () => el.querySelector<HTMLButtonElement>('[aria-controls="explore-layer-menu"]')!.click());
      const select = el.querySelector<HTMLSelectElement>(picker === 'Layers' ? '#explore-layer-menu select' : '.workspace-plan-notice select')!;
      expect(select.parentElement?.textContent).toContain(picker === 'Layers' ? 'Select a field' : picker);
      await act(async () => {
        select.value = 'two';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
    }
    expect(target()).toBe('two');
    const [success, denied] = getCurrentPosition.mock.calls[0]!;
    await act(async () => outcome === 'success' ? success(position) : denied({ code: 1 }));
    expect(target()).toBe('two');
    expect(el.querySelector('.explore-location-chip')?.textContent).toContain('Finney');
    expect(el.textContent).not.toMatch(/Finding your location|Location permission denied/);
    expect(window.location.hash).toBe(finney);
    await act(async () => locate.click());
    expect(getCurrentPosition).toHaveBeenCalledTimes(2);
    await act(async () => getCurrentPosition.mock.calls[1]![0](position));
    expect(target()).toBe('point');
    expect(el.querySelector('.explore-location-chip')?.textContent).toContain('Your location');
    expect(window.location.hash).toBe('#/explore');
  } finally { await act(async () => root.unmount()); el.remove(); }
});
it.each(['complete first', 'still pending', 'permission denied'])('renders GPS in the current language when switching from English: %s', async order => {
  window.location.hash = '#/explore';
  const getCurrentPosition = vi.fn();
  vi.stubGlobal('navigator', { geolocation: { getCurrentPosition } });
  const fetcher = vi.fn(async () => Response.json({ fields: [], enabled: false }));
  vi.stubGlobal('fetch', fetcher);
  const el = document.createElement('div'); document.body.append(el);
  const root = createRoot(el);
  const changeLanguage = () => act(async () => el.querySelector<HTMLElement>('.er-code')!.click());
  const status = () => el.querySelector('.explore-status')?.textContent;
  const locate = () => act(async () => el.querySelector<HTMLButtonElement>('.explore-map-controls button:nth-child(3)')!.click());
  const succeed = () => act(async () => getCurrentPosition.mock.calls.at(-1)![0]({ coords: { latitude: 42.03, longitude: -93.62 } }));
  try {
    await act(async () => root.render(createElement(LanguageProvider, null, createElement(ExplorePage))));
    await locate();
    if (order === 'complete first') await succeed();
    await changeLanguage();
    if (order !== 'complete first') expect(status()).toContain('Buscando tu ubicación');
    await changeLanguage();
    if (order === 'permission denied') {
      await act(async () => getCurrentPosition.mock.calls[0]![1]({ code: 1 }));
      expect(status()).toContain('위치 정보 접근이 거부');
      await locate();
    }
    if (order !== 'complete first') await succeed();
    for (const selector of ['.explore-location-chip', 'h1', '[data-testid="assistant"]']) {
      expect(el.querySelector(selector)?.textContent).toContain('내 위치');
    }
    expect(el.querySelector('[data-testid="assistant"]')?.getAttribute('data-context-label')).toBe('Your location');
    const count = fetcher.mock.calls.length;
    await changeLanguage();
    expect(el.querySelector('.explore-location-chip')?.textContent).toContain('Your location');
    expect(fetcher.mock.calls).toHaveLength(count);
    expect(window.location.hash).toBe('#/explore');
  } finally { await act(async () => root.unmount()); el.remove(); }
});
it('does not translate an external place name that matches a GPS label', async () => {
  window.location.hash = '#/explore?lat=38&lon=-100&label=Your+location';
  localStorage.setItem(LANGUAGE_STORAGE_KEY, 'ko');
  vi.stubGlobal('fetch', async () => Response.json({ fields: [] }));
  const el = document.createElement('div'); const root = createRoot(el);
  try {
    await act(async () => root.render(createElement(LanguageProvider, null, createElement(ExplorePage))));
    expect(el.querySelector('.explore-location-chip')?.textContent).toContain('Your location');
  } finally { await act(async () => root.unmount()); }
});
it('requires an explicit active field when multiple boundaries are selected', async()=>{
  window.location.hash=finney;
  vi.stubGlobal('fetch',vi.fn(async (url:unknown)=>({ok:true,json:async()=>String(url).includes('/api/fields?')?{fields}:{enabled:false}})));
  const el=document.createElement('div');document.body.append(el);const root=createRoot(el);
  try {
    await act(async()=>{root.render(createElement(LanguageProvider,null,createElement(ExplorePage)));await new Promise(r=>setTimeout(r,20));});
    await act(async()=>{(el.querySelectorAll('.mock-field')[0] as HTMLButtonElement).click();});
    expect(el.querySelector('[data-testid="planner-inputs"]')?.getAttribute('data-field')).toBe('one');
    await act(async()=>{(el.querySelectorAll('.mock-field')[1] as HTMLButtonElement).click();});
    expect(el.querySelector('[data-testid="planner-inputs"]')).toBeNull();
    const select=el.querySelector('.workspace-planner select') as HTMLSelectElement;
    expect(select).not.toBeNull();
    await act(async()=>{select.value='two';select.dispatchEvent(new Event('change',{bubbles:true}));});
    expect(el.querySelector('[data-testid="planner-inputs"]')?.getAttribute('data-field')).toBe('two');
  } finally {await act(async()=>root.unmount());el.remove();}
});
it('opens a demo field and gives the assistant its real location',async()=>{
  window.location.hash='#/explore?lat=42.0563&lon=-93.495&label=Story';
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>({fields:[]})}));
  const el=document.createElement('div');document.body.append(el);const root=createRoot(el);
  try{
    await act(async()=>root.render(createElement(LanguageProvider,null,createElement(ExplorePage))));
    await act(async()=>{await new Promise(r=>setTimeout(r,20));});
    expect(el.querySelector('.explore-location-chip')?.textContent).toContain('Story');
    expect(el.querySelector('[data-testid="assistant"]')?.textContent).toBe('Story');
  }finally{await act(async()=>root.unmount());el.remove();}
});
