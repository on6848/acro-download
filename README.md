# Acrobat PDF まとめて保存

![画面](screenshot.png)

スマホのブラウザで、複数のAdobe Acrobat / Document Cloud共有URLを貼り付け、
取得できたPDFをZIPでまとめて保存する小さなWebアプリです。

## 使い方（Renderで公開）

1. このフォルダをGitHubのリポジトリに入れる
2. Renderで「New > Web Service」
3. GitHubリポジトリを指定
4. RuntimeはDocker
5. Deploy
6. 発行された `https://...onrender.com` をスマホで開く

`render.yaml` を使ったBlueprintデプロイでも可。

## ローカル

Docker:
```bash
docker build -t acrobat-bulk .
docker run --rm -p 3000:3000 acrobat-bulk
```

ブラウザで http://localhost:3000

## 対象

- `https://acrobat.adobe.com/...`
- `https://documentcloud.adobe.com/...`
- 公開・閲覧可能な共有リンク
- 所有者がダウンロードを許可しているPDF

以下は対象外:
- パスワード必須
- Adobeアカウントへのログイン必須
- ダウンロード禁止
- 共有解除済み
- Adobe以外のURL

## 注意

AdobeのWebビューアUI変更によって、ダウンロードボタンのセレクタ調整が必要になる場合があります。
このアプリはアクセス制限やダウンロード禁止を回避しません。
