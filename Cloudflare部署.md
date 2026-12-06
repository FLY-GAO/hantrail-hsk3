# Cloudflare Workers + D1 部署

## 本地预览

在项目根目录使用 Node.js 24：

```sh
npm ci
npx wrangler d1 migrations apply DB --local
npm run cf:dev
```

打开 <http://127.0.0.1:8787>。版本库中的 `wrangler.jsonc` 使用占位的数据库 ID，供本地开发和构建检查使用。

## 部署到自己的 Cloudflare 账号

1. 使用 `npx wrangler login` 登录自己的 Cloudflare 账号，再用 `npx wrangler d1 create my-hsk3-db` 创建 D1 数据库。
2. 把 `wrangler.jsonc` 复制为 `wrangler.local.jsonc`。填入自己的 Worker 名称以及新数据库的 `database_name` 和 `database_id`，保留绑定名 `DB`。
3. 执行以下命令。部署成功后，Wrangler 会显示访问地址。

```sh
npm run cf:migrate
npm run cf:deploy
```

远程迁移和部署命令都读取 `wrangler.local.jsonc`。该文件已被 Git 忽略。

## 导入账号与排行榜名单

在已忽略的 `private/` 目录中准备两份 JSON 文件。账号文件 `student-codes.json` 是学号字符串数组，保留前导零。榜单文件 `student-names.json` 是包含 `studentCode` 和 `name` 字段的对象数组。两份文件中的学号应一致。

```sh
node scripts/student-accounts.mjs private/student-codes.json private/accounts.sql
node scripts/student-roster.mjs private/student-names.json private/roster.sql
npx wrangler d1 execute DB --remote --config wrangler.local.jsonc --file private/accounts.sql
npx wrangler d1 execute DB --remote --config wrangler.local.jsonc --file private/roster.sql
```

现有批量导入脚本按学号设置初始密码，并在首次登录时强制修改。这个初始密码规则适合受控的课堂试用。用于正式环境时，应改用随机的个人临时密码，并私下交给学生。重复导入会保留已有账号的密码和学习进度。排行榜会向符合访问条件的登录用户显示上榜学生的姓名和学号。

也可以把同一批 SQL 用于本地 D1，执行时将 `--remote --config wrangler.local.jsonc` 改为 `--local`。对于 Node.js 本地服务，可以先启动并停止服务，让它初始化 `data/students.sqlite`，再用 SQLite 工具执行生成的 SQL。
