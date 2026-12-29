<div align="center">

<h1>anachrolint 🕰️</h1>

<p align="center">
  <img src="https://img.shields.io/badge/three.js-r90%20%E5%88%B0%20r188-30363d?style=for-the-badge" alt="three.js: r90 到 r188">
  <img src="https://img.shields.io/badge/phaser-3.0%20%E5%88%B0%204.3-3b7dd8?style=for-the-badge" alt="phaser: 3.0 到 4.3">
  <img src="https://img.shields.io/badge/%E6%9C%83%E5%91%BC%E5%8F%AB%20AI-%E4%B8%8D%E6%9C%83-8a5a00?style=for-the-badge" alt="會呼叫 AI: 不會">
  <img src="https://img.shields.io/badge/node-20%2B-339933?style=for-the-badge" alt="node: 20+">
  <img src="https://img.shields.io/badge/%E6%8E%88%E6%AC%8A-MIT-30363d?style=for-the-badge" alt="授權: MIT">
</p>

<h3><a href="README.md">English</a> | 繁體中文</h3>

照你專案鎖定的函式庫版本，抓出<b>不屬於這一版</b>的 API 寫法。<br>
目前支援 three.js 和 Phaser。

<br>

![範例的結果：這一版已經移除的寫法，還有函式庫從來沒有過的名稱，每筆都附改法](docs/run.png)

</div>

AI 助手常把版本搞混：專案明明是 r170，它寫 `renderer.outputEncoding`；網頁載入的是 r128，它卻寫 `outputColorSpace`。這兩種都不會報錯，只是顏色不對。anachrolint 會先讀你的 lockfile，再拿程式碼和那一版比對。

每一筆都會附上官方說明的連結。規則是固定的資料，過程中不會呼叫 AI，也不會把任何東西傳出你的電腦。輸出目前只有英文。

## 功能特色 🎯

- [x] **兩個方向都查**：已經移除的，還有這一版還沒有的
- [x] **從來沒存在過的名稱**也抓得到，並告訴你正確的在哪裡
- [x] **附上改法**和官方說明的連結
- [x] **照你真正用的版本**，從 lockfile、網頁或 `node_modules` 讀出來
- [x] **每一版匯出的每個名稱**：three.js 156 版、Phaser 65 版
- [x] **只看你改過的行**，用 `--diff`
- [x] **可以讀** JavaScript、TypeScript、JSX、HTML、Vue、Svelte、Astro 和 shader 檔

## 環境需求 📦

| 需要 | 用途 |
| :-- | :-- |
| Node 20 以上 | 全部功能 |
| 用到 three.js（r90 以上）或 Phaser 3、4 的專案 | 檢查的對象 |
| git | 只有 `--diff` 會用到 |

## 快速開始 🚀

在你的專案裡執行：

```
npx --allow-git=root github:jackychenlu/anachrolint
```

npm 12 沒有這個參數就不會安裝 GitHub 上的套件，舊版 npm 會直接忽略它。目前還沒放上 npm。

想先看它抓到東西的樣子，可以用這個 repo 附的範例：

```
git clone https://github.com/jackychenlu/anachrolint.git
cd anachrolint
npm install
npm run example
```

### 讓 AI 助手自己檢查

把這段加進 `AGENTS.md` 或 `CLAUDE.md`：

```
After you edit three.js or Phaser code, run `npx --allow-git=root github:jackychenlu/anachrolint --diff` and fix what it reports.
```

`--diff` 只回報上次 commit 之後改過的行，舊問題不會一起跳出來。

## 選項 🎛️

| 選項 | 作用 |
| :-- | :-- |
| `src index.html` | 只檢查這些檔案或資料夾，不寫就是目前的資料夾 |
| `--diff`、`--diff=main` | 只看上次 commit 之後，或和 `main` 相比新增的行 |
| `--lib three@0.170.0` | 改用這個版本檢查，適合升級前先看看 |
| `--strict` | 有警告也算失敗 |
| `--json` | 給其他程式讀的輸出 |
| `--rules` | 列出所有規則和適用版本 |
| `--pack my.json` | 加入你自己的規則 |

結束代碼 0 是沒有壞掉的寫法，1 是有錯誤，2 是有東西沒檢查到，例如找不到版本。

error 代表這個寫法已經移除，或這一版還沒有。warning 代表它即將淘汰、意思變了，或是 anachrolint 不確定那是什麼物件。要略過某一行，在行尾加上 `// anachrolint-ignore three/clock`，或在上一行寫 `anachrolint-ignore-next-line`。

## 運作方式 🧭

```mermaid
flowchart LR
    P["你的專案"] --> V["用哪一版？<br>網頁、lockfile、<br>node_modules、package.json"]
    P --> F["讀程式碼"]
    V --> C{"比對"}
    F --> C
    N["每一版匯出的<br>每個名稱"] --> C
    R["59 條規則<br>管方法和屬性"] --> C
    C --> G["已經移除"]
    C --> Y["這一版還沒有"]
    C --> X["從來沒存在過"]
    C --> M["意思變了"]
```

## 版本從哪裡來 🔎

1. 網頁裡的 CDN 網址或 import map，或放在網頁旁邊的函式庫檔案。
2. `package-lock.json`、`pnpm-lock.yaml`、`yarn.lock` 或 `bun.lock`。
3. `node_modules` 裡安裝的那一份。
4. `package.json` 允許的最低版本。

可以讀 JavaScript、TypeScript、JSX、HTML、Vue、Svelte、Astro 和 shader 檔。打包後和壓縮過的檔案會跳過。

## 每一版的每個名稱 📚

anachrolint 內建一張表，記錄 three.js 和 Phaser 每一版匯出的所有名稱：three.js 從 r90 到 r188 共 156 版，Phaser 從 3.0 到 4.3 共 65 版。範圍包括 `THREE.*`、`three/addons` 裡的檔案和名稱、`three/webgpu`、`three/tsl`，以及整棵 `Phaser.*`，細到單一按鍵代碼。程式用到你這一版沒有的名稱時，會告訴你它是哪一版才加入或移除，還是根本沒存在過，以及最接近的寫法。

這張表由 `npm run build-names` 直接從 npm 上的套件讀出來，不是人工輸入，過程也不會執行函式庫的程式。Phaser 的部分和 5 個版本的型別定義比對過，100 個名稱有 99 個一致，其餘是型別定義有寫、函式庫實際上沒有匯出的名稱。

物件的方法和屬性（例如 `renderer.outputEncoding`）不在表裡，那些靠下面的規則。

## 規則 📏

three.js 有 32 條（查到 r188），Phaser 3 和 4 有 27 條（查到 4.3）。每條都有官方來源、適用版本，以及至少一個該抓到和一個不該抓到的測試。

版本號也和 npm 上的真實套件核對過：`npm run verify-packs` 會下載每次改動前後的版本，直接在檔案裡找那個 API。76 個版本號裡有 64 個這樣確認過，另外 12 個是文件上寫的淘汰時間。這一步有必要，因為文件不一定準：Phaser 3.50 的說明寫 `createStaticLayer` 已移除，實際上到 3.60 才真的不見。

規則格式和 JavaScript 無關，之後其他引擎也能用。說明在 [docs/rule-format.md](docs/rule-format.md)（英文）。

## 多常誤報？ 📊

我們拿 220 個公開專案來測，其中用到這兩個函式庫的檔案有 7,505 個。它在 26 個專案裡回報了 149 處，我們全部看過，147 處正確，2 處誤報。這兩處都是專案自己往函式庫加了東西，所以 three.js 雖然沒有 `THREE.OrbitControls`，在那裡卻能用。

不過這些專案也幫我們找出了 anachrolint 自己的錯，所以這個數字偏漂亮。換成 96 個它從沒看過的專案，16 處回報裡有 14 處正確。

名稱比對是後來才加的。另外拿 1,035 個專案、15,342 個檔案來測，多回報了 27 處，24 處正確。這也是修掉途中發現的錯之後的結果。細節在 [docs/measurements.md](docs/measurements.md)（英文）。

## 做不到的事 🚫

- 物件的方法和屬性，它只認得規則裡有的改動。沒有回報，不代表程式碼都是新寫法。
- 用全域的 `THREE` 或 `require('three')` 時，其他 script 可以往裡面加名稱，所以 three.js 從來沒有的名稱，在那裡只有看起來像打錯字才會以警告回報。
- 只當成 TypeScript 型別使用的名稱交給編譯器檢查。
- 只能在同一個檔案裡追蹤型別。`this.boss.setTintFill()` 因為名字特別所以抓得到，但不明物件上的 `encoding` 這種常見名字不會回報。
- 不支援 Phaser 2，也不支援 r90 之前的 three.js。
- 規則需要持續維護。你的版本比規則最後檢查的版本新時，輸出會提醒你。
- 我們沒有量過 AI 助手多常犯這種錯。測試裡大多數近期的專案都沒有問題。
- 如果你用 TypeScript，而且型別套件和函式庫版本一致，編譯器已經能抓到大部分被移除的名稱。anachrolint 多做的是一般 JavaScript、HTML 網頁、shader 文字、意思改變的寫法，以及告訴你怎麼改。

## 常見問題 🤔

### ❓ 它說找不到版本

自己指定，例如 `--lib three@0.170.0`。有東西沒檢查到時，結束代碼是 2。

### ❓ 某一行本來就沒問題

在行尾加上 `// anachrolint-ignore three/clock`（換成那條規則的名稱），或在上一行寫 `anachrolint-ignore-next-line`。

### ❓ 我用 TypeScript，還需要它嗎？

型別套件和函式庫版本一致的話，編譯器已經能抓到大部分被移除的名稱。anachrolint 多做的是 HTML 網頁、shader 文字、意思改變的寫法，以及告訴你怎麼改。

## 類似的工具 🧰

[Context7](https://github.com/upstash/context7) 在 AI 寫程式之前提供新文件，但不檢查結果。[threejs-upgrade](https://buildwithclaude.com/skill/threejs-upgrade) 這個 skill 會檢查 three.js，但只對照一個固定版本。Phaser 官方有從 3 升到 4 的[遷移 skill](https://github.com/phaserjs/phaser/tree/master/skills/v3-to-v4-migration)。[llm-code-validator](https://pypi.org/project/llm-code-validator/) 對 Python 函式庫做類似的事。

## 授權 📝

[MIT](LICENSE)。和 three.js、Phaser 官方沒有關係。
