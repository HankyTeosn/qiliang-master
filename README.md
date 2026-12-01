# 起量大师 · Qiliang Master

Meta（Facebook / Instagram）广告批量投放桌面工具，Windows，Electron + React + Ant Design。
当前版本 **6.66**。

一个广告系列下按「广告组 × 创意」矩阵批量出广告：几个创意、每张创意分多少组、素材走本地路径还是应用内上传、要不要关掉 Meta 的自动改写，都在一屏里配完，点一次创建全部铺出去。

---

## 它解决什么问题

手动在 Ads Manager 里建 200 个广告组 × 5 个创意 = 1000 次点击起步。这个工具把这件事压成：

1. 填一次广告账户、主页、预算、像素、投放地区
2. 广告组数量填 `200`
3. 加 5 张创意，每张「投放广告组」填 `40`
4. 点「立即创建」

200 个广告组按顺序切开，前 40 组挂创意 1，41–80 挂创意 2，以此类推。连续同一批创意的组打包成一次提交，200 组只提交 5 次，不会把账号打到限流。

---

## 功能

### 广告结构

- **广告组数量**：1–250，一次铺满
- **按序分组**：每张创意填一个数字 N，自动分到接下来 N 个广告组；不填则用下拉框手选。输入框里实时显示「剩 X 组」，填超了自动钳到剩余数
- **复用 / 分身**：复用 = 整张创意连数据一起复制到下一位；分身 = 开一个新窗口，带着当前全部配置一起继续编辑，两个窗口各建各的，系列 id 不互相抢
- **系列条数**：同配置批量起多条系列

### 素材

- **两种上传方式**（二选一）
  - `点创建时上传`：选文件只记路径，点「立即创建」才真正上传，适合先排版后上传
  - `选中即上传`：选中就传，立刻拿到 image hash / video id
- 视频走分片上传，带百分比进度；图片走直传
- 创意来源三种：本地图片、本地视频、**已有帖子**（填帖子编号）

### 账户

- **多账户本地库**：账户下拉可以并存多个号，「设为默认」决定启动时用哪个，删除只清本地
- 添加只需粘贴 Facebook 登录成功后跳转的那整条地址，程序自己解析里面的 `access_token`，并用 Graph `/me` 验一次
- 全部走本地文件 `%APPDATA%\qiliang-master\cl-accounts.json`，不经过任何中间服务器

### 帖子与主页

- 每张创意带一个「帖子主页」字段。选「现有帖子」时自动识别帖子真实所属主页填进去，不改动顶部那个手动填的主页编号
- 多张创意来自不同主页时各带各的，互不覆盖

**帖号怎么填，三种情况：**

| 你填的 | 程序行为 |
|---|---|
| `主页编号_帖号`（带下划线） | 直接用你这个前缀，不联网、不看顶部主页 |
| 纯帖号，反查命中 | 自动填本卡「帖子主页」，并提示认出的主页编号与名称 |
| 纯帖号，反查失败 | 「帖子主页」留空，黄字提示你手填，不会拿顶部主页顶上去 |

反查是拿账户名下每个主页**自己的 page token** 去问 `主页id_帖号` 这个复合对象在不在它名下。用账号级的 user token 查同一个对象会撞 `(#10) pages_read_engagement`，这是老版本识别不出来的原因。

### Meta 侧的两个开关

- **素材增强**（进阶赋能型素材增强）：`跟随账户默认` / `关闭增强` / `开启增强`。关闭时把 81 项 creative feature 全标 OPT_OUT，Meta 不改写文案、不自动裁图；开启时全标 OPT_IN
- **多广告主广告**（Multi-Advertiser Ads）：`跟随账户默认` / `开启` / `关闭`，对应创意上的 `contextual_multi_ads.enroll_status`

两个开关都按 Meta 的规则在**创建创意的那一次请求**里写入 —— 这两个字段 Meta 只认创建，事后 PATCH 一律无效。

### 其它

- 系列/广告组/广告三级预算策略、竞价策略、开始结束时间、CBO、成效目标
- 投放地区、设备平台、年龄、性别、语言、版位控制
- 追踪参数（url_tags）
- 任务队列、并发数可调、逐条进度
- 浅色 / 深色主题，顶栏右上角直接切，选择记在本机
- 「关于」页放版本、作者、许可、仓库地址与反馈入口

---

## 安装

免安装，解压即用。

1. 下载 `qiliang-master-6.66-win-x64.zip`
2. 解压到任意目录（路径别带空格更稳）
3. 双击 `起量大师.exe`

首次启动会在 `%APPDATA%\qiliang-master` 建配置目录。在「创建」页点右上角账户下拉 →「添加账户」，按弹窗里给的链接去 Facebook 登录，把**登录成功后跳转回来的那整条地址**粘进去即可。程序自己从里面取 `access_token`，不需要你手动摘。没有账号登录这一步。

账户存在 `%APPDATA%\qiliang-master\cl-accounts.json`（`{ accounts: [...], defaultId }`），可以并存多个号，按 `accountId` 去重，下拉里可以「设为默认」和删除。

> 6.66 起程序名与配置目录都改为 `起量大师` / `qiliang-master`。从旧版升级需要注意：旧配置在 `%APPDATA%\chuangliang-assistant`，不会自动迁移。老版 `config.json` 里的那个 Facebook 账户会在首次启动时自动迁进新的账户库；如果没迁到，重装版重新添加一次即可。

---

## 使用

### 最短路径

1. 「创建」页 → 填广告账户编号、主页编号、系列名称
2. 系列预算、像素编号、投放地区（必填）
3. 广告组数量：`200`
4. 「广告创意」选 `现有帖子` 或 `本地图片/视频`，填帖子编号或选文件
5. 「投放广告组」填 `40`
6. 需要多张创意就点「复用」，改掉帖子编号/素材，同样填 `40`
7. 点「立即创建」，任务页看进度

### 关于「帖子打不开」

用「现有帖子」投放时，如果填的是一条视频/图文帖，Meta 会为主页自动建一条**未发布**（`is_published: false`）的影子帖专供广告使用。公开 permalink 打不开是正常的，广告预览和投放不受影响。

---

## 已知限制

- 只支持 Meta Marketing API v24.0 及当前账户已开通的权限；没开 `pages_manage_ads` 之类的权限，对应功能会直接报 Meta 原始错误
- 「素材增强」的 81 项 feature 名单是当前版本实测可用的集合。Meta 调整字段后需要同步
- 按序分组一次最多 250 组，超过请分多次
- 「任务」页右上角可调并发（大任务 / 子任务）。一次创建超过 200 个广告时，建议大任务并发保持 2–3，避免账号被临时限流
- 同一时刻只处理一批工单：点「立即创建」后本批立刻入队、界面不锁，可以继续配下一批或换账户，但下一批要等上一批跑完才真正开始

---

## 目录结构

发行包（解压后）：

```
qiliang-master-6.66/
├── 起量大师.exe                   主程序
├── resources/
│   ├── app/                      应用代码，可直接覆盖升级
│   │   ├── package.json
│   │   ├── node_modules/         运行时依赖（axios、electron-conf、electron-log 等）
│   │   └── out/
│   │       ├── main/             主进程（Graph 直发、分片上传、系列 id 认领）
│   │       ├── preload/          桥接白名单
│   │       └── renderer/         界面
│   └── app-update.yml
├── *.dll / *.pak / locales/      Electron 运行时
├── README.md
└── LICENSE
```

本仓库（只放应用代码，不放 350 MB 的 Electron 运行时）：

```
qiliang-master/
├── app/                 → 对应发行包的 resources/app/
│   ├── package.json
│   └── out/{main,preload,renderer}/
├── docs/INSTALL.md      安装、配置、代理、报错对照
├── README.md
├── CHANGELOG.md
└── LICENSE
```

要拿到能直接双击运行的完整包，去 [Releases](https://github.com/HankyTeosn/qiliang-master/releases) 下 `qiliang-master-6.66-win-x64.zip`（约 130 MB）。仓库里的 `app/out/` 可以直接覆盖到已有安装的 `resources/app/out/` 上升级，不需要重下运行时。

---

## 关于

| | |
|---|---|
| 项目 | 起量大师 · Qiliang Master |
| 版本 | 6.66 |
| 作者 | HankyTeosn |
| 仓库 | https://github.com/HankyTeosn/qiliang-master |
| 许可 | MIT（见 [LICENSE](LICENSE)） |
| 问题反馈 | [Issues](https://github.com/HankyTeosn/qiliang-master/issues) |
| 更新记录 | [CHANGELOG.md](CHANGELOG.md) |

第三方组件遵循各自许可：Electron（MIT）、React（MIT）、Ant Design（MIT）。本项目与 Meta Platforms, Inc. 无隶属或背书关系，Facebook、Instagram、Meta 是其各自所有者的商标。

---

## 免责

本工具通过 Meta 官方 Marketing API 操作你自己的广告账户，所有请求都带着你填的 access token 直发 `graph.facebook.com`。不采集、不上传任何数据到第三方服务器，配置与 token 只存在本机 `%APPDATA%\qiliang-master`。

广告投放涉及真实花费，测试时请把系列状态设为暂停、预算设小，先小批量验证再放大。
