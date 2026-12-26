# Acrobat PDF まとめて保存

Adobe の共有 URL を貼り付けると、複数の PDF を 1 つの ZIP にまとめて保存する Web アプリである。

![画面](screenshot.png)

## 概要

- **課題**：Adobe Acrobat の共有リンクで受け取った PDF は、スマホのブラウザでは 1 件ずつビューアを開いて保存する必要があり、件数が多いと手間がかかる。
- **作ったもの**：共有 URL をまとめて貼り付けて 1 回押すと、取得できた PDF と URL ごとの成否の記録が 1 つの ZIP で保存される。URL の前後に文章が混ざっていても、画面側で URL のみを抜き出す。
- **工夫した点**：サーバーのヘッドレスブラウザ（Playwright の Chromium）で共有ページを開き、7 種類のセレクター（`aria-label`・`title`・ボタンの文字）でダウンロードボタンを探す。ボタンがない場合は、読み込み済みのリソースから PDF の候補を最大 25 件取得し、先頭が `%PDF-` のものを PDF と判定する。
- **規模・成果**：1 回に最大 50 件の URL を処理する。サーバーは `server.js` の 1 ファイル（251 行）であり、Render の無料プランで Docker のコンテナとして動く。

## 使った技術

```mermaid
flowchart LR
  subgraph br["スマホ・PC のブラウザ"]
    ui["URL を貼り付ける画面<br>HTML・JavaScript"]
  end
  subgraph render["Render（Docker のコンテナ）"]
    ex["API と画面の配信<br>Node.js・Express 5"]
    pw["Playwright<br>Chromium"]
    zip["archiver<br>ZIP の作成"]
    ex --> pw -- "PDF" --> zip
  end
  adobe["Adobe の共有ページ"]
  ui -- "POST /api/download" --> ex
  pw <--> adobe
  zip -- "ZIP" --> ui
```

| 技術 | 用途 |
|---|---|
| Node.js・Express 5 | API（`POST /api/download`、`GET /health`）と画面の配信 |
| Playwright（Chromium） | 共有ページを開き、PDF を保存する |
| archiver | 取得した PDF と記録を ZIP にまとめ、そのまま応答として送る |
| HTML・JavaScript | URL を貼り付ける画面（ライブラリなし） |
| Docker・Render | Playwright 公式のイメージで動かし、無料プランで公開する |

## 処理の流れ

```mermaid
sequenceDiagram
  actor U as 利用者（スマホのブラウザ）
  participant P as public/index.html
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

ZIP には、取得できた PDF と、URL ごとの成否を記録した `_download-report.json` が入る。同じ名前の PDF が複数ある場合は、2 件目以降の名前に「 (2)」からの番号を付ける。1 件も取得できなかった場合は、ZIP を返さず、URL ごとのエラーを画面に表示する。

## ファイルの役割

| ファイル | 役割 |
|---|---|
| `public/index.html` | URL を貼り付ける画面。文章が混ざっていても URL だけを抜き出し、件数を表示する |
| `server.js` | `POST /api/download`（PDF の取得と ZIP の作成）と `GET /health`（死活監視）を提供する |
| `Dockerfile` | Playwright 公式のイメージ（v1.55.0）を土台に、`node server.js` を起動する |
| `render.yaml` | Render の Blueprint の設定（Docker、無料プラン、`/health` で死活監視） |
| `screenshot.png` | README とリンクのカバー画像に使う画面の撮影 |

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
