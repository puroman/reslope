import assert from "node:assert/strict";
import test from "node:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { zipSync, strToU8 } from "fflate";
import { installCli } from "./cli.mts";
import { approveDevice, openPage, startClientHarness } from "./fixture.mts";

for (const mount of ["", "/migration"]) {
  test(`Package redirect and editor permission change at ${mount || "/"}`, {timeout: 150_000}, async t => {
    const {browser,directory,publicUrl,oidc,database} = await startClientHarness(t,mount);
    const owner=await browser.newPage(); owner.setDefaultTimeout(12000);
    const cli=await installCli(directory,publicUrl); await approveDevice(t,owner,cli,publicUrl,oidc);
    const archive=join(directory,"package.zip");
    await writeFile(archive,zipSync({"index.html":strToU8("<h1>Package fixture</h1>"),"nested/info.txt":strToU8("nested file"),"media.bin":new Uint8Array([0,1,2,250,255])}));
    const pkg=await cli.run("publish",archive,"--title","Package fixture","--visibility","private");
    const packageEdit=await owner.goto(publicUrl+"/s/"+pkg.slug+"/edit",{waitUntil:"domcontentloaded"});
    assert.equal(packageEdit!.status(),200, `package editor ended at ${owner.url()}`);
    assert.equal(new URL(owner.url()).pathname,mount+"/s/"+pkg.slug);
    await owner.waitForSelector("iframe.fs-frame");
    await database.pool.query("UPDATE versions SET package_meta=NULL WHERE id=$1", [pkg.versionId]);
    await openPage(owner,publicUrl+"/s/"+pkg.slug+"/edit?version="+pkg.versionId);
    await owner.waitForSelector(".ve-mode button:not([disabled])");
    await owner.click(".editor-bar .ve-secondary");
    const binary = await owner.waitForSelector('button[title="media.bin (binary or too large, not editable)"]');
    assert.equal(await binary!.evaluate(el=>el.disabled),true);
    await owner.waitForSelector(".editor textarea");
    await owner.$eval(".editor textarea",el=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value")!.set!.call(el,"<h1>Updated legacy folder</h1>");el.dispatchEvent(new Event("input",{bubbles:true}));});
    await owner.waitForSelector(".editor-bar [data-ui-action=update]:enabled");
    const [legacySave] = await Promise.all([owner.waitForResponse(r=>r.request().method()==="POST"&&new URL(r.url()).pathname.endsWith("/edit")),owner.click(".editor-bar [data-ui-action=update]")]);
    assert.equal(legacySave.status(),200);
    const bytes=await owner.evaluate(async path=>Array.from(new Uint8Array(await (await fetch(path)).arrayBuffer())),publicUrl+"/api/preview/"+pkg.slug+"/media.bin");
    assert.deepEqual(bytes,[0,1,2,250,255]);
    const created=await owner.evaluate(async base=>{const r=await fetch(base+"/api/v1/publications",{method:"POST",headers:{"content-type":"application/json","Idempotency-Key":crypto.randomUUID()},body:JSON.stringify({title:"Editor permission fixture",html:"<h1>Original</h1>"})});if(!r.ok)throw Error("publish failed "+r.status);return r.json()},publicUrl);
    const [{id:siteId}]= (await database.pool.query("SELECT id FROM sites WHERE slug=$1",[created.slug])).rows;
    const teamContext=await browser.createBrowserContext();
    try {
      const team=await teamContext.newPage(); team.setDefaultTimeout(12000);
      await openPage(team,publicUrl+"/api/auth/login?return_to="+encodeURIComponent(mount+"/"));
      await Promise.all([team.waitForNavigation(),team.click("button[name=account][value=team]")]);
      const teamId=await team.evaluate(async base=>(await (await fetch(base+"/api/v1/auth/me")).json()).user.id,publicUrl);
      const grant=()=>owner.evaluate(async ({base,siteId,teamId})=>{const r=await fetch(base+"/api/v1/authorization/bindings",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({resource:{type:"site",id:siteId},subject:{type:"user",id:teamId},roleId:"editor"})});if(!r.ok)throw Error("grant "+r.status+" "+await r.text());return r.json()}, {base:publicUrl,siteId,teamId});
      const binding=await grant();
      await openPage(team,publicUrl+"/s/"+created.slug+"/edit?version="+created.versionId);
      await team.waitForSelector(".ve-mode button:not([disabled])"); await team.click(".editor-bar .ve-secondary");
      await team.waitForSelector(".editor textarea");
      await team.$eval(".editor textarea",el=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value")!.set!.call(el,"<h1>Retained draft</h1>");el.dispatchEvent(new Event("input",{bubbles:true}));});
      await team.waitForSelector(".editor-bar [data-ui-action=update]:enabled");
      const revoked=await owner.evaluate(async ({base,binding})=>(await fetch(base+"/api/v1/authorization/bindings/"+binding.id,{method:"DELETE",headers:{"content-type":"application/json"},body:JSON.stringify({expectedRevision:binding.revision})})).status,{base:publicUrl,binding});
      assert.equal(revoked,200);
      const [denied]=await Promise.all([team.waitForResponse(r=>r.request().method()==="POST"&&new URL(r.url()).pathname.endsWith("/edit")),team.click(".editor-bar [data-ui-action=update]")]);
      assert.ok([403,404].includes(denied.status()));
      assert.match(await team.$eval(".editor textarea",el=>el.value),/Retained draft/);
      const before=(await database.pool.query("SELECT current_version_id FROM sites WHERE id=$1",[siteId])).rows[0].current_version_id;
      assert.equal(before,created.versionId);
      await grant();
      const [saved]=await Promise.all([team.waitForResponse(r=>r.request().method()==="POST"&&new URL(r.url()).pathname.endsWith("/edit")),team.click(".editor-bar [data-ui-action=update]")]);
      assert.equal(saved.status(),200); assert.notEqual((await saved.json()).versionId,created.versionId);
    } finally {await teamContext.close()}
  });
}
