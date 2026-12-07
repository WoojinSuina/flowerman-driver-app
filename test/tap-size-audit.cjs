const { chromium } = require(process.env.NP + "/playwright");
(async () => {
  const b = await chromium.launch({ executablePath: "/usr/bin/google-chrome" });
  const p = await b.newPage({ viewport: { width: 360, height: 760 } });
  await p.goto("http://localhost:4173/");
  const small = new Map();
  const audit = async (where) => {
    const r = await p.evaluate(() => [...document.querySelectorAll("button, input, textarea")].filter((e) => e.offsetParent).map((e) => { const b = e.getBoundingClientRect(); return { t: (e.getAttribute("aria-label") || e.textContent || e.className).trim().slice(0, 30), c: e.className, w: Math.round(b.width), h: Math.round(b.height) }; }).filter((x) => x.w < 48 || x.h < 44));
    for (const x of r) small.set(x.c + "|" + x.t.replace(/\d|\$/g, ""), `${where}: "${x.t}" .${x.c} ${x.w}x${x.h}`);
  };
  const click = (t) => p.getByRole("button", { name: t }).first().click();
  await audit("routes");
  await click(/sample route/); await audit("stops");
  await p.locator(".storecard:not(.next)").nth(1).click(); await audit("ask"); await click(/^Cancel$/);
  await p.locator(".storecard.next").click(); await audit("delivery");
  await click(/^Edit$/); await audit("delivery-edit");
  await click(/Next: check/); await audit("sign");
  const c = p.locator(".sigpad canvas"); const bb = await c.boundingBox();
  await p.mouse.move(bb.x + 20, bb.y + 50); await p.mouse.down(); await p.mouse.move(bb.x + 120, bb.y + 90); await p.mouse.up();
  await click(/Next: payment/); await audit("pay");
  await p.locator(".paidrow .editbtn").click(); await audit("pay-edit"); await p.locator(".paidrow .editbtn").click();
  await click("Not Paid"); await p.locator(".field textarea").fill("x");
  await p.locator(".appfoot .cta").click(); await p.waitForSelector(".paper"); await p.waitForTimeout(1100); await audit("printed");
  await click(/Fix this invoice/); await audit("fix"); await click(/^Cancel$/);
  await click(/Settings|On phone|phone|send/).catch(()=>{});
  await p.locator(".syncpill").click(); await audit("settings");
  console.log([...small.values()].join("\n"));
  await b.close();
})();
