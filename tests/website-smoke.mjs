import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "chrome" });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const posts = [];
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", async route => {
    const req = route.request();
    const url = new URL(req.url());
    const kind = url.pathname.split("/").pop();
    if (url.hostname === "challenges.cloudflare.com")
      return route.fulfill({ contentType: "application/javascript", body: 'window.turnstile={render:()=>1,getResponse:()=>"test",reset:()=>{}}' });
    if (url.hostname !== "nestindia.net") return route.abort();
    if (kind === "backend-config.js") return route.fulfill({ contentType:"application/javascript",
      body:'window.NestConfig={api:"https://nestindia.net",siteKey:"test"}' });
    if (url.pathname.startsWith("/api/")) {
      if (req.method() === "POST") {
        posts.push([kind,req.postDataJSON()]);
        return route.fulfill({ json:{data:{saved:true,emailSent:true,message:"Saved"}} });
      }
      return route.fulfill({json:{data:kind === "employees" ? [{id:"123456789012345678901234",display_name:"Test employee"}] :
        [{ fields:{ title:"Published", body:"Public text" } }]}});
    }
    if (!/^\/(js\/[\w-]+\.js|[\w-]+\.html)$/.test(url.pathname)) return route.abort();
    const body = await readFile(new URL("../../NEST_INDIA"+url.pathname,import.meta.url));
    return route.fulfill({contentType:kind.endsWith("js")?"application/javascript":"text/html",body});
  });
  for (const file of ["home","careers","reviews","contact"]) {
    await page.goto("https://nestindia.net/"+file+".html");
    if (file === "home") {
      await page.waitForSelector("[data-feed] article");
      assert.equal(await page.locator("[data-feed] article").count(),2);
      continue;
    }
    await page.waitForFunction(() => window.turnstile);
    for (const kind of file==="careers"?["applications","interviews"]:[file==="contact"?"enquiries":"reviews"]) {
      await page.evaluate(kind => {
        const form = document.querySelector("#application form,#review-form,#form");
        if (form.elements.mode) {
          form.elements.mode.value=kind;
          form.elements.mode.dispatchEvent(new Event("change"));
        }
        for(const el of form.elements) {
          if (el.name==="mode" || el.name==="website" || el.disabled) continue;
          if (el.tagName==="SELECT") el.selectedIndex=1;
          if (el.type==="checkbox") el.checked=true;
          if (["text","textarea"].includes(el.type)) el.value="Example customer";
          if (el.type==="email") el.value="test@example.org";
        }
        form.requestSubmit();
      },kind);
      await page.waitForFunction(() => document.body.textContent.includes("Saved"));
      assert.equal(posts.at(-1)?.[0],kind);
      assert.equal(posts.at(-1)[1].fields.consent,true);
      assert.equal(posts.at(-1)[1].captcha,"test");
      console.log(kind,"passed");
      await page.evaluate(()=>{const s=document.querySelector("#submission-status");if(s)s.textContent=""});
    }
  }
  assert.deepEqual(errors,[]);
} finally { await browser.close(); }
