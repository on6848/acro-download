import express from "express";
import archiver from "archiver";
import { chromium } from "playwright";
import path from "path";
import fs from "fs";
import os from "os";
import crypto from "crypto";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

const isAdobeShareUrl = (value) => {
  try {
    const u = new URL(value);
    return (
      u.protocol === "https:" &&
      (
        u.hostname === "acrobat.adobe.com" ||
        u.hostname.endsWith(".acrobat.adobe.com") ||
        u.hostname === "documentcloud.adobe.com" ||
        u.hostname.endsWith(".documentcloud.adobe.com")
      )
    );
  } catch {
    return false;
  }
};

function safeFilename(name, fallback) {
  const cleaned = (name || fallback || "document")
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return cleaned.toLowerCase().endsWith(".pdf") ? cleaned : `${cleaned}.pdf`;
}

// 同じ名前の PDF を上書きしないように、使用済みの名前には「 (2)」からの番号を付ける。
// Windows と macOS での展開時の上書きも防ぐため、大文字と小文字は区別しない。
function uniqueFilename(dir, filename) {
  const used = new Set(fs.readdirSync(dir).map(f => f.toLowerCase()));
  const { name, ext } = path.parse(filename);
  let candidate = filename;
  for (let n = 2; used.has(candidate.toLowerCase()); n++) {
    candidate = `${name} (${n})${ext}`;
  }
  return candidate;
}

async function downloadOne(context, url, outDir, index) {
  const page = await context.newPage();
  const result = { url, ok: false, filename: null, error: null };

  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForTimeout(2500);

    // Adobe UI changes from time to time, so try several accessible selectors.
    const selectors = [
      'button[aria-label*="Download" i]',
      'button[title*="Download" i]',
      '[role="button"][aria-label*="Download" i]',
      'button:has-text("Download")',
      'button:has-text("ダウンロード")',
      '[role="button"]:has-text("Download")',
      '[role="button"]:has-text("ダウンロード")'
    ];

    let downloaded = null;

    for (const selector of selectors) {
      const locator = page.locator(selector).first();
      if (await locator.count()) {
        try {
          if (await locator.isVisible({ timeout: 1000 })) {
            const dlPromise = page.waitForEvent("download", { timeout: 12000 });
            await locator.click({ timeout: 5000 });
            const dl = await dlPromise;
            downloaded = dl;
            break;
          }
        } catch {}
      }
    }

    if (!downloaded) {
      // Some viewers expose a PDF response without a visible download button.
      // Inspect resource URLs already loaded and try likely PDF resources.
      const candidates = await page.evaluate(() => {
        const urls = performance.getEntriesByType("resource")
          .map(x => x.name)
          .filter(Boolean);
        return [...new Set(urls)].filter(u =>
          /\.pdf(?:$|\?)/i.test(u) ||
          /download/i.test(u) ||
          /documentcloud/i.test(u)
        );
      });

      for (const candidate of candidates.slice(0, 25)) {
        try {
          const r = await context.request.get(candidate, {
            headers: { Referer: url },
            timeout: 15000
          });
          const ct = (r.headers()["content-type"] || "").toLowerCase();
          if (r.ok() && (ct.includes("application/pdf") || candidate.toLowerCase().includes(".pdf"))) {
            const buf = await r.body();
            if (buf.length > 1000 && buf.subarray(0, 5).toString() === "%PDF-") {
              const filename = uniqueFilename(outDir, safeFilename(`document-${index + 1}.pdf`));
              const full = path.join(outDir, filename);
              fs.writeFileSync(full, buf);
              result.ok = true;
              result.filename = filename;
              await page.close();
              return result;
            }
          }
        } catch {}
      }

      throw new Error("ダウンロードボタンまたはPDF本体を取得できませんでした。共有設定でダウンロードが許可されていない可能性があります。");
    }

    const suggested = downloaded.suggestedFilename();
    const filename = uniqueFilename(outDir, safeFilename(suggested, `document-${index + 1}.pdf`));
    const full = path.join(outDir, filename);
    await downloaded.saveAs(full);

    // Lightweight PDF signature check.
    const head = fs.readFileSync(full).subarray(0, 5).toString();
    if (head !== "%PDF-") {
      fs.unlinkSync(full);
      throw new Error("取得内容がPDFではありませんでした。");
    }

    result.ok = true;
    result.filename = filename;
    return result;
  } catch (e) {
    result.error = e?.message || String(e);
    return result;
  } finally {
    await page.close().catch(() => {});
  }
}

app.post("/api/download", async (req, res) => {
  const raw = Array.isArray(req.body?.urls) ? req.body.urls : [];
  const urls = [...new Set(raw.map(x => String(x).trim()).filter(Boolean))];

  if (!urls.length) {
    return res.status(400).json({ error: "URLを1件以上入力してください。" });
  }
  if (urls.length > 50) {
    return res.status(400).json({ error: "1回につき50件までです。" });
  }

  const invalid = urls.filter(u => !isAdobeShareUrl(u));
  if (invalid.length) {
    return res.status(400).json({
      error: "Adobe Acrobat / Document Cloud のHTTPS共有URLだけを入力してください。",
      invalid
    });
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "acrobat-bulk-"));
  let browser;

  try {
    browser = await chromium.launch({
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });

    const context = await browser.newContext({
      acceptDownloads: true,
      locale: "ja-JP",
      userAgent:
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 " +
        "(KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
    });

    const results = [];
    // Sequential on purpose: gentler on Adobe and hosting memory.
    for (let i = 0; i < urls.length; i++) {
      results.push(await downloadOne(context, urls[i], tmp, i));
    }

    const ok = results.filter(r => r.ok);
    if (!ok.length) {
      return res.status(422).json({
        error: "PDFを取得できませんでした。",
        results
      });
    }

    const report = {
      createdAt: new Date().toISOString(),
      requested: urls.length,
      downloaded: ok.length,
      failed: results.length - ok.length,
      results
    };
    fs.writeFileSync(
      path.join(tmp, "_download-report.json"),
      JSON.stringify(report, null, 2),
      "utf-8"
    );

    const zipName = `acrobat-pdfs-${new Date().toISOString().slice(0, 10)}.zip`;
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${zipName}"`);

    const archive = archiver("zip", { zlib: { level: 6 } });
    archive.on("error", err => {
      console.error(err);
      if (!res.headersSent) res.status(500).end();
      else res.end();
    });
    archive.pipe(res);

    for (const item of ok) {
      archive.file(path.join(tmp, item.filename), { name: item.filename });
    }
    archive.file(path.join(tmp, "_download-report.json"), {
      name: "_download-report.json"
    });

    await archive.finalize();
  } catch (e) {
    console.error(e);
    if (!res.headersSent) {
      res.status(500).json({ error: "サーバー処理に失敗しました。", detail: String(e?.message || e) });
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    setTimeout(() => fs.rm(tmp, { recursive: true, force: true }, () => {}), 15000);
  }
});

app.get("/health", (_, res) => res.json({ ok: true }));

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`Acrobat Bulk Downloader: http://localhost:${port}`);
});
