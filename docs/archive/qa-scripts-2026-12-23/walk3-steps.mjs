try {
  await step("g3-shelf", async () => {
    await nav("index.html", 1440, 900); await waitFor("document.querySelectorAll('#books .book:not(.book-new)').length >= 3"); await sleep(700);
    await shot("g3-shelf-1440");
    console.log("  covers:", JSON.stringify(await js("[...document.querySelectorAll('.book-cover')].map(c => c.textContent.replace(/\\s+/g, ' ').trim())")), "| empty placeholders:", await js("document.querySelectorAll('.book-thumb.empty').length"), "| banner:", await js("document.getElementById('mockWarn').innerText.replace(/\\s+/g, ' ').slice(0, 90)"));
    await nav("index.html", 390, 844); await waitFor("document.querySelectorAll('#books .book:not(.book-new)').length >= 3"); await sleep(700); await shot("g3-shelf-390");
    console.log("  phone banner:", await js("document.getElementById('mockWarn').innerText.replace(/\\s+/g, ' ').slice(0, 90)"));
  });
  await step("g3-roam", async () => {
    await nav("index.html?dev=1"); await click("#btnRoam");
    await waitFor("window.dyna && !document.querySelector('#notebook').classList.contains('hidden')", 20000); await sleep(1500);
    await js("dyna.write('月亮为什么不会掉下来？', 150, 300, 40); true"); await sleep(600);
    await js("dyna.go('ask')"); await sleep(3500);
    console.log("  after ask: status =", await js("document.getElementById('status').textContent"), "| elements:", JSON.stringify(await js("dyna.elements()")));
    await shot("g3-roam-ask-1440");
    await js("dyna.sketch('M 700 900 Q 800 760 980 900')"); await sleep(600);
    await js("dyna.go('ask')"); await sleep(3500);
    console.log("  after 2nd ask: status =", await js("document.getElementById('status').textContent"), "| elements:", JSON.stringify(await js("dyna.elements()")));
    await shot("g3-roam-ask2-1440");
    await js("dyna.goLasso(120, 260, 520, 120)"); await sleep(3500);
    console.log("  after lasso: status =", await js("document.getElementById('status').textContent"));
    await shot("g3-roam-lasso-1440");
    console.log("  log:", JSON.stringify(await js("dyna.log(6)")));
  });
  await step("g3-roam-phone", async () => {
    await nav("index.html?dev=1", 390, 844); await click("#btnRoam");
    await waitFor("window.dyna && !document.querySelector('#notebook').classList.contains('hidden')", 20000); await sleep(1200);
    await js("dyna.write('为什么会下雨？', 150, 300, 40); true"); await sleep(600);
    await js("dyna.go('ask')"); await sleep(3500); await shot("g3-roam-390");
    console.log("  phone status:", await js("document.getElementById('status').textContent"));
  });
  await step("g3-en", async () => {
    await nav("index.html?lang=en", 1440, 900); await waitFor("document.querySelectorAll('#books .book:not(.book-new)').length >= 3"); await sleep(700);
    console.log("  html lang:", await js("document.documentElement.lang"), "| covers:", JSON.stringify(await js("[...document.querySelectorAll('.book-cover')].map(c => c.textContent.replace(/\\s+/g, ' ').trim())")));
    await shot("g3-shelf-en-1440");
    await nav("index.html?lang=en", 390, 844); await waitFor("document.querySelectorAll('#books .book:not(.book-new)').length >= 3"); await sleep(600); await shot("g3-shelf-en-390");
  });
} finally {
  try { ws.close(); } catch {}
  try { edge.kill(); } catch {}
  await sleep(300);
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
}
fs.writeFileSync(path.join(OUT, "flows-report3.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
const bad = report.filter((r) => r.errors.length);
console.log(`\n共 ${report.length} 步，${bad.length} 步有 console 错误或失败。`);
process.exit(bad.length ? 2 : 0);
