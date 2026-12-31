import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { disposableDatabase, startApi } from "../../../apps/api/test/fixture.mts";
import { startLocalGateway } from "../../../scripts/migration/local-gateway.mjs";
import { startWebProcess } from "../../../apps/web/test/fixtures.mts";
import { openChromium } from "../../../apps/web/test/chromium.mts";
import { installCli } from "./cli.mts";
const operatorToken = randomBytes(32).toString('hex');
for (const mount of ['', '/migration']) test('Anonymous home isolation at ' + (mount || '/'), { timeout: 90000 }, async t => {
 const storage = await mkdtemp(join(tmpdir(), 'terra-anon-')); const cleanup = new AsyncDisposableStack(); cleanup.defer(() => rm(storage,{recursive:true,force:true}));
 try {
  const browser = await openChromium(t); const db = await disposableDatabase(); cleanup.defer(db.close); const gate=await startLocalGateway({basePath:mount}); cleanup.defer(gate.close);
  const api=await startApi({NODE_ENV:'production',PATH:process.env.PATH, RESLOPE_API_HOST:'127.0.0.1',RESLOPE_API_PORT:'0',RESLOPE_BASE_PATH:mount,RESLOPE_PUBLIC_URL:gate.publicUrl,RESLOPE_DATABASE_URL:db.url,RESLOPE_DB_DRIVER:'postgres',RESLOPE_STORAGE_DRIVER:'local',RESLOPE_DATA_DIR:storage,RESLOPE_DEFAULT_VISIBILITY:'private',RESLOPE_CREATE_POLICY:'open',RESLOPE_RATE_LIMIT:'off',RESLOPE_PUBLISH_API_TOKEN:operatorToken}); cleanup.defer(api.stop as () => Promise<any>);
  const web=await startWebProcess(t,api.base,{basePath:mount,publicUrl:gate.publicUrl}); gate.use({api:api.base,web:web.origin});
  const a=await browser.createBrowserContext(), b=await browser.createBrowserContext(); try {
   const first=await a.newPage(), second=await b.newPage(); first.setDefaultTimeout(8000); second.setDefaultTimeout(8000); await first.setViewport({width:1440,height:960}); await second.setViewport({width:1440,height:960}); await first.goto(gate.publicUrl+'/'); await second.goto(gate.publicUrl+'/');
   const create=await first.evaluate(async base=>{ const f=new FormData(); f.set('mode','paste'); f.set('title','Private browser artifact'); f.set('html','<h1>Private browser artifact</h1>'); f.set('visibility','private'); const r=await fetch(base+'/api/v1/artifacts',{method:'POST',body:f}); if (!r.ok) throw Error('publish '+r.status); return r.json() }, gate.publicUrl);
   assert.ok(create.slug);
   assert.equal(await first.$('a[href*="/api/auth/login"]'), null, "No sign-in link without a provider");
   const pub=await second.evaluate(async base=>{ const f=new FormData(); f.set('mode','paste'); f.set('title','Public browser artifact'); f.set('html','<h1>Public browser artifact</h1>'); f.set('visibility','public'); const r=await fetch(base+'/api/v1/artifacts',{method:'POST',body:f}); if(!r.ok) throw Error('public publish '+r.status); return r.json() }, gate.publicUrl); assert.ok(pub.slug); await db.pool.query("UPDATE sites SET visibility='public' WHERE slug=$1",[pub.slug]);
   await first.goto(gate.publicUrl+'/'); await second.goto(gate.publicUrl+'/');
   const r={mount:mount||'/', ownerHas:(await first.content()).includes('Private browser artifact'), strangerHas:(await second.content()).includes('Private browser artifact'),ownerHeading:await first.$eval('main h1',e=>e.textContent),strangerHeading:await second.$eval('main h1',e=>e.textContent)}; console.log(JSON.stringify(r));
   assert.equal(r.strangerHas,false); assert.equal(r.ownerHas,true,'owner home must include browser-owned private artifact');
   await first.click('.ds-nav-fold[aria-controls=feed-places]'); await first.waitForSelector('#feed-scope-public',{visible:true}); await first.click('#feed-scope-public'); await first.waitForFunction(() => document.querySelector('#feed-results')?.textContent.includes('Public browser artifact')); assert.ok(!(await first.$eval('#feed-results',e=>e.textContent)).includes('Private browser artifact'));
   await first.click('#feed-scope-owned'); await first.waitForFunction(() => document.querySelector('#feed-results')?.textContent.includes('Private browser artifact'));
   const search='input[type=search]'; await first.waitForSelector(search,{visible:true}); await first.type(search,'no such artifact'); await first.waitForFunction(() => new URLSearchParams(location.search).get('q') === 'no such artifact' && !!document.querySelector('.ds-empty'));
   await first.click('main button[aria-label="Clear filters"]'); await first.waitForFunction(() => document.querySelector('#feed-results')?.textContent.includes('Private browser artifact'));
   const card = '[data-artifact-id="'+create.slug+'"]';
   await first.locator(card+' button[aria-label="Actions for Private browser artifact"]').click();
   await first.locator('::-p-aria([name="Pin"][role="menuitem"])').click(); await first.waitForSelector('.ds-scrim',{hidden:true});
   await first.waitForSelector('[data-pinned-artifact="'+create.slug+'"]'); await first.goto(gate.publicUrl+'/?scope=pinned');
   await first.waitForFunction(title => document.querySelector('#feed-results')?.textContent.includes(title), {}, 'Private browser artifact');
   await first.reload(); await first.waitForFunction(title => document.querySelector('#feed-results')?.textContent.includes(title), {}, 'Private browser artifact');
   await first.click('#feed-collections'); await first.locator('main button[aria-label="New collection"]').click(); await first.locator('[role=alertdialog] input, [role=dialog] input').fill('Local folder'); await first.keyboard.press('Enter');
   await first.waitForFunction(() => document.querySelector('.app-heading')?.textContent.includes('Local folder'));
   await first.reload(); await first.locator('#feed-collections').click(); await first.waitForFunction(() => [...document.querySelectorAll('[data-collection-id]')].some(el => el.textContent.includes('Local folder')));
   const ownerAccess = await first.evaluate(async ({base,slug}) => { const r = await fetch(base+'/api/v1/anonymous-feed'); const body = await r.json(); return {cache:r.headers.get('cache-control'), owns:body.owned.some((site: any)=>site.slug===slug), canEdit:body.permissions[slug]?.canEditContent}; },{base:gate.publicUrl,slug:create.slug});
   assert.match(ownerAccess.cache!,/private, no-store/); assert.equal(ownerAccess.owns,true); assert.equal(ownerAccess.canEdit,true);
   const authority = await second.evaluate(async ({base,slug}) => { const r=await fetch(base+'/api/v1/anonymous-feed'); return {cache:r.headers.get('cache-control'), body:await r.text(), preview:(await fetch(base+'/api/preview/'+slug+'/')).status}; }, {base:gate.publicUrl,slug:create.slug});
   assert.match(authority.cache!,/private, no-store/); assert.ok(!authority.body.includes('Private browser artifact')); assert.ok([403,404].includes(authority.preview));
   await first.goto(gate.publicUrl+'/s/'+create.slug); await first.waitForSelector('[data-artifact-version]');
   await first.waitForFunction(slug => (localStorage.getItem('sites:recent:v1') ?? '').includes(slug), {}, create.slug);
   await first.goto(gate.publicUrl+'/?scope=recent'); await first.locator(card+' button[aria-label="Actions for Private browser artifact"]').click();
   await first.locator('::-p-aria([name="Save a copy"][role="menuitem"])').click();
   await first.waitForFunction(slug => /\/s\/[^/]+$/.test(location.pathname) && !location.pathname.endsWith(slug), {}, create.slug);
   // The browser has no control for these any more. The operator token does them here.
   const cli = await installCli(storage, gate.publicUrl, { token: operatorToken });
   const word = async (wanted: string | null) => { await first.goto(gate.publicUrl+'/'); await first.waitForSelector(card); assert.equal(await first.$eval(card, el => el.querySelector('.lib-word')?.textContent ?? null), wanted); };
   await cli.run('lifecycle', 'set', create.slug, 'active', '--draft'); await word('Draft');
   await cli.run('lifecycle', 'set', create.slug, 'active', '--no-draft'); await word(null);
   const { versions } = await cli.run('versions', 'list', create.slug);
   await cli.run('versions', 'official', create.slug, versions[0].id); await word('Official');
   await cli.run('lifecycle', 'set', create.slug, 'retired'); await word('Retired');
   console.log(JSON.stringify({mount:mount||'/', publicScope:true, ownedScope:true, search:true, privatePreviewDenied:authority.preview, noStore:true}));
  } finally {await a.close(); await b.close()}
 } finally {await cleanup.disposeAsync()}
});
