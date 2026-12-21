# Acrobat PDF まとめて保存

Adobe Acrobat / Document Cloud の共有 URL を複数貼り付けると、サーバーがヘッドレスブラウザで PDF を取得し、1 つの ZIP にまとめて返す Web アプリである。スマホのブラウザから使う前提で作っており、Render の無料プランで動かす。

![画面](screenshot.png)

## 処理の流れ

```mermaid
sequenceDiagram
  actor U as 利用者（スマホのブラウザ）
  participant P as index.html
  participant S as server.js（Express）
  participant B as Chromium（Playwright）
  participant A as Adobe の共有ページ
  U->>P: 共有 URL を貼り付けて「一括ダウンロード」
  P->>S: POST /api/download {urls}
  S->>S: 重複の除去・件数（50 件まで）と URL の検査
  loop URL ごとに 1 件ずつ
    S->>B: 新しいページで URL を開く
    B->>A: ページの読み込み
    alt ダウンロードボタンがある
      B->>A: ボタンを押して PDF を保存
    else ボタンがない
      B->>A: 読み込み済みのリソースから PDF を探して取得
    end
    S->>S: 先頭が %PDF- であるかを検査
  end
  S-->>P: ZIP（PDF ＋ _download-report.json）
  P-->>U: ZIP を保存
```

ZIP には、取得できた PDF と、URL ごとの成否を記録した `_download-report.json` が入る。1 件も取得できなかった場合は、ZIP を返さず、URL ごとのエラーを画面に表示する。

## ファイルの役割

| ファイル | 役割 |
|---|---|
| `index.html` | URL を貼り付ける画面。文章が混ざっていても URL だけを抜き出し、件数を表示する |
| `server.js` | `POST /api/download`（PDF の取得と ZIP の作成）と `GET /health`（死活監視）を提供する |
| `Dockerfile` | Playwright 公式のイメージ（v1.55.0）を土台に、`node server.js` を起動する |
| `render.yaml` | Render の Blueprint の設定（Docker、無料プラン、`/health` で死活監視） |
| `screenshot.png` | README とリンクのカバー画像に使う画面の撮影 |

> [!WARNING]
> `server.js` は `public/` フォルダーを静的ファイルとして配信する。今のリポジトリでは `index.html` が直下にあるため、そのままでは `/` を開いても画面が表示されない。`index.html` を `public/index.html` に移すと表示される。

## 動かし方

### Render で公開する

1. Render で「New > Web Service」を選び、このリポジトリを指定する。
2. Runtime に Docker を選んでデプロイする。`render.yaml` を使った Blueprint のデプロイでもよい。
3. 発行された `https://….onrender.com` をスマホで開く。

### 手元で動かす

```bash
docker build -t acrobat-bulk .
docker run --rm -p 3000:3000 acrobat-bulk
```

ブラウザで http://localhost:3000 を開く。

## 取得できる PDF

- 対象：`https://acrobat.adobe.com/…` と `https://documentcloud.adobe.com/…`（サブドメインを含む）の HTTPS の共有リンクのうち、公開されていて、所有者がダウンロードを許可している PDF。
- 対象外：パスワードが必要な PDF、Adobe アカウントへのログインが必要な PDF、ダウンロードが禁止された PDF、共有が解除された PDF、Adobe 以外の URL。

1 回に送れる URL は 50 件までである。URL は、Adobe とホスティングの負荷を抑えるために 1 件ずつ順に処理する。

## 注意

- Adobe の Web ビューアの画面が変わると、`server.js` のダウンロードボタンのセレクター（`aria-label`・`title`・ボタンの文字で探す）の修正が必要になる。
- 本アプリは、アクセス制限やダウンロードの禁止を回避しない。
