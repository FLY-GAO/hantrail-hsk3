<p align="center">
  <img src="public/favicon.svg" width="64" height="64" alt="">
</p>

<h1 align="center">HSK3 单词大冒险</h1>

<p align="center">
  <strong>HSK 3 Word Adventure</strong><br>
  为泰语母语者设计的中文词汇练习网站<br>
  <span lang="th">ฝึกคำศัพท์ภาษาจีนระดับ HSK 3 สำหรับผู้เรียนชาวไทย</span>
</p>

<p align="center">
  <a href="#学习体验">学习体验</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="Cloudflare部署.md">部署到 Cloudflare</a>
</p>

<p align="center">
  <strong>18</strong> 课 · <strong>489</strong> 个词 · <strong>108</strong> 道情境题
</p>

![桌面课程地图，显示中泰双语导航、英泰释义设置和各课关卡](docs/screenshots/course-map.png)

## 学习体验

每课从单词关起步，再逐步解锁听力、情境填空和综合挑战。比如学「行李」时，学生先读懂旅行场景，再选出符合语境的词。提交答案后，就能看到为什么选「行李」，以及它和「箱子」「护照」的区别。

- **用熟悉的语言理解新词。** 界面和情境题解析使用中泰双语。词义默认同时显示英语和泰语，可以随时切换。
- **把时间留给还没掌握的词。** 根据答题情况安排间隔复习，错题本集中保留出错词汇。练习中途退出，下次可以接着做。
- **游客可直接练习，班级可同步进度。** 游客进度保存在当前设备，登录后可跨设备同步。班级榜单最多展示前 10 名，通关数相同时，以各已通过关卡的历史最高分取平均后排名。

<details>
<summary>查看手机端答题与中泰双语解析</summary>

![手机端情境填空题，显示正确选项、拼音、英泰释义和双语解析](docs/screenshots/practice-mobile.png)

</details>

<details>
<summary>查看班级进度排行榜</summary>

截图中的姓名、学号和成绩均为演示数据。

![班级排行榜，展示示例学生的累计通关数和平均正确率](docs/screenshots/leaderboard-demo.png)

</details>

## 快速开始

使用 Node.js **24.13 或更高的 24.x 版本**，在项目目录运行：

```sh
npm start
```

打开 [http://127.0.0.1:3000](http://127.0.0.1:3000)，无需账号即可体验。服务用 SQLite 在 `data/` 初始化本地数据库。Windows 用户也可以双击 [start-local.cmd](start-local.cmd)。

## 部署与维护

班级环境支持 Cloudflare Workers + D1，安装、迁移和账号导入见 [部署指南](Cloudflare部署.md)。学生账号由维护者导入，首次登录时修改初始密码。排行榜仅向已完成首次改密的登录用户开放。

把班级名单、导入文件和数据库备份放在 `private/` 或仓库外，实际 Cloudflare 配置放在本机的 `wrangler.local.jsonc`。仓库提供配置模板和数据库迁移。

<details>
<summary>源码入口与本地验证</summary>

| 入口 | 用途 |
| --- | --- |
| [public/](public/) | 页面、词库、情境题和练习逻辑 |
| [server.mjs](server.mjs) | Node.js + SQLite 后端 |
| [cloudflare/](cloudflare/) | Cloudflare Worker 和 D1 迁移 |
| [scripts/](scripts/) | 题库核查、账号导入和备份 |
| [test/](test/) | 使用合成数据的本地测试 |

```sh
npm test
node scripts/audit-question-bank.mjs
```

需要验证本地 Worker 和 D1 时，再运行：

```sh
npm ci
npm run cf:build
npm run cf:check-runtime
```

</details>
