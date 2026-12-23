try {
  await step("g2-shelf", async () => {
    await nav("index.html", 1440, 900); await waitFor("document.querySelectorAll('#books .book:not(.book-new)').length >= 3"); await sleep(600);
    await shot("g2-shelf-1440");
    console.log("  covers:", JSON.stringify(await js("[...document.querySelectorAll('.book-cover')].map(c => c.className.replace('book-cover ','') + ':' + c.textContent.replace(/\\s+/g,' ').trim())]")), "| placeholders:", await js("document.querySelectorAll('.book-thumb.empty').length"));
    await nav("index.html", 390, 844); await waitFor("document.querySelectorAll('#books .book:not(.book-new)').length >= 3"); await sleep(600); await shot("g2-shelf-390");
    console.log("  phone banner text:", await js("document.getElementById('mockWarn').innerText.replace(/\\s+/g,' ').slice(0, 70)"));
    await nav("index.html?eink=1", 1440, 900); await waitFor("document.querySelectorAll('#books .book:not(.book-new)').length >= 3"); await sleep(600); await shot("g2-shelf-eink-1440");
  });
  await step("g2-lab", async () => {
    await nav("lab.html", 1440, 900); await sleep(900); await shot("g2-lab-picker-1440");
    await nav("lab.html", 1024, 1366); await sleep(700); await shot("g2-lab-picker-1024");
    await nav("lab.html", 390, 844); await sleep(700); await shot("g2-lab-picker-390");
    await click('.lesson-card[href="#gravity"]'); await waitFor("location.hash === '#gravity' && document.body.dataset.page === 'immersive-lab'"); await sleep(1200);
    console.log("  from picker -> back:", await js("document.getElementById('home').getAttribute('href') + ' | ' + document.getElementById('home').textContent"));
    await shot("g2-lab-course-390");
    await js("sessionStorage.removeItem('lab.pickedAt')");
    await nav("lab.html#history", 1440, 900); await sleep(1200);
    console.log("  direct -> back:", await js("document.getElementById('home').getAttribute('href') + ' | ' + document.getElementById('home').textContent"), "| openCannon n/a");
  });
  await step("g2-nb", async () => {
    console.log("  new notebook:", await newNotebook("月亮为什么绕着地球转？", "no"));
    await waitFor("window.dyna && !document.querySelector('#notebook').classList.contains('hidden')", 20000); await idle(); await sleep(1500);
    await shot("g2-nb-start-1440");
    console.log("  openCannon visible:", await js("!document.getElementById('openCannon').classList.contains('hidden')"));
    await js("dyna.go('ask')"); await idle(); await sleep(800); await shot("g2-nb-ask1-1440");
    await js("dyna.go('ask')"); await idle(); await sleep(1800); await shot("g2-nb-ask2-1440");
    await js("dyna.go('ask')"); await idle(); await sleep(800); await shot("g2-nb-ask3-1440");
    await click("#btnClose"); await waitFor("!document.querySelector('#shelf').classList.contains('hidden')", 20000); await sleep(500); await shot("g2-nb-closed-1440");
    console.log("  toast:", JSON.stringify(await js("document.getElementById('toast').textContent")), "| toast size:", await js("(() => { const r = document.getElementById('toast').getBoundingClientRect(); return Math.round(r.width) + 'x' + Math.round(r.height); })()"));
  });
  await step("g2-en", async () => {
    await js("localStorage.setItem('dyna.lang','en')");   // 书架语言：以实际 key 为准，下面打印确认
    await nav("index.html?lang=en", 1440, 900); await waitFor("document.querySelectorAll('#books .book:not(.book-new)').length >= 3"); await sleep(600);
    console.log("  html lang:", await js("document.documentElement.lang"), "| covers:", JSON.stringify(await js("[...document.querySelectorAll('.book-cover')].map(c => c.textContent.replace(/\\s+/g,' ').trim())]")));
    await shot("g2-shelf-en-1440");
  });
  await step("g2-roam", async () => {
    await nav("index.html?dev=1"); await click("#btnRoam");
    await waitFor("window.dyna && !document.querySelector('#notebook').classList.contains('hidden')", 20000); await sleep(1200);
    await js("dyna.write('月亮为什么不会掉下来？', 150, 300, 40)"); await sleep(300); await idle(); await sleep(1800); await shot("g2-roam-idle-1440");
    console.log("  after idle:", await js("document.getElementById('status').textContent"), "| roamLog:", JSON.stringify(await js("(page().roamLog||[]).length")));
    await js("dyna.go('ask')"); await idle(); await sleep(1800); await shot("g2-roam-ask-1440");
    console.log("  after ask:", await js("document.getElementById('status').textContent"), "| roamLog:", JSON.stringify(await js("(page().roamLog||[]).map(e=>e.tool).join(',')")));
    await nav("index.html?dev=1", 390, 844); await click("#btnRoam");
    await waitFor("window.dyna && !document.querySelector('#notebook').classList.contains('hidden')", 20000); await sleep(1000);
    await js("dyna.write('为什么会下雨？', 150, 300, 40)"); await sleep(300); await idle(); await sleep(1800); await shot("g2-roam-390");
  });
  await step("g2-missing", async () => {
    await nav("guide.html?id=does-not-exist"); await sleep(700); await shot("g2-missing-guide");
    console.log("  guide (0.7s):", await js("(document.querySelector('.gone-note')?.textContent || document.body.innerText.slice(0,30)).trim()"));
    await sleep(2200); console.log("  guide (3s) path:", await js("location.pathname"));
    await nav("discovery.html?id=does-not-exist"); await sleep(700); await shot("g2-missing-discovery");
    console.log("  discovery (0.7s):", await js("(document.querySelector('.gone-note')?.textContent || '').trim()"));
    await sleep(2200); console.log("  discovery (3s) path:", await js("location.pathname"));
  });
  await step("g2-studio", async () => {
    await nav("studio.html"); await waitFor("document.getElementById('send') && !document.getElementById('send').hidden");
    console.log("  studio label (idle):", await js("document.getElementById('model').textContent"));
    await js("(() => { const q = document.getElementById('question'); q.value = '影子为什么会变长？'; document.querySelector('#send').closest('form').requestSubmit(); return true; })()");
    await waitFor("!document.getElementById('send').hidden && document.getElementById('status').textContent.startsWith('已完成')", 40000); await sleep(2500); await shot("g2-studio-1440");
    console.log("  studio label (after build):", await js("document.getElementById('model').textContent"));
  });
} finally {
  try { ws.close(); } catch {}
  try { edge.kill(); } catch {}
  await sleep(300);
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
}
fs.writeFileSync(path.join(OUT, "flows-report2.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
const bad = report.filter((r) => r.errors.length);
console.log(`\n共 ${report.length} 步，${bad.length} 步有 console 错误或失败。`);
process.exit(bad.length ? 2 : 0);
