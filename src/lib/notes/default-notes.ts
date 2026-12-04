// ============================================================
// 新用户注册时的默认笔记
//
// 正文是产品自带的语法速查文档，随代码一起发布（不依赖运行时读文件，
// standalone 构建也能用）。注册瞬间与欢迎笔记一起落库，卡片上的修改时间
// 取注册时间，具体时间由 onboard 的 seedDefaultNotes 统一注入。
// ============================================================

import type { StudioPreset } from "@/components/studio/use-studio-theme";

export interface DefaultNote {
  title: string;
  content: string;
}

/** 欢迎笔记的标题（onboard 建笔记、下面的主题映射共用同一份常量） */
export const WELCOME_NOTE_TITLE = "欢迎使用织念";

/**
 * 默认笔记首次打开时使用的主题与背景图。
 *
 * 主题是套餐（preset 决定配色 + 所属场景），背景图必须属于该场景，
 * 所以按图片对应的场景选套餐：雪日 / 暖云 / 雨林。
 * 用户之后自己改的主题会覆盖掉这个默认值。
 */
export interface DefaultNoteTheme {
  preset: StudioPreset;
  /** 背景图 URL，需属于 preset 对应场景（snow / cloud / rain） */
  background: string;
}

export const DEFAULT_NOTE_THEMES: Record<string, DefaultNoteTheme> = {
  [WELCOME_NOTE_TITLE]: {
    preset: "light-snow",
    background: "/backgrounds/snow/snow-04.webp",
  },
  "Markdown语法": {
    preset: "khaki-cloud",
    background: "/backgrounds/cloud/cloud-02.webp",
  },
  "Mermaid图表语法": {
    preset: "dark-rain",
    background: "/backgrounds/rain/rain-03.webp",
  },
};

export const DEFAULT_NOTES: DefaultNote[] = [
  {
    title: "Markdown语法",
    content: "Markdown 是一种轻量级标记语言，用简单的纯文本符号就能写出带格式的文档。它最大的优点是：源码本身可读，渲染后排版漂亮。GitHub、掘金、Notion、Typora、微信排版等大量平台都支持。\n\n# 1. 标题\n\n# 一级标题\n\n## 二级标题\n\n### 三级标题\n\n#### 四级标题\n\n#### 后面要加空格。最多支持 6 级。\n\n# 2. 强调（粗体 / 斜体 / 删除线）\n\n**粗体**\n*斜体*\n***粗斜体***\n~~删除线~~\n\n# 3. 列表\n\n无序列表（-、\\*、+ 都可以）：\n\n- 苹果\n- 香蕉\n  - 嵌套项\n  - 嵌套项\n\n有序列表：\n\n1. 第一步\n2. 第二步\n   1. 子步骤\n\n任务列表：\n\n- [x] 已完成\n- [ ] 未完成\n\n# 4. 链接与图片\n\n[markdown教程](https://markdown.com.cn/basic-syntax/)\n[带标题的链接](https://markdown.com.cn/basic-syntax/ \"标题\")\n\n![图片描述](https://p9-passport.byteacctimg.com/img/user-avatar/22f8a706dcab90f18fb6ef781f7a4595~300x300.image)\n![图片描述](a.png \"图片标题\")\n图片语法就是链接前面多一个 !。方括号里是 alt 文本（图片加载失败时显示）。\n\n# 5. 代码\n\n行内代码：用反引号包起来\n\n使用 `git status` 查看状态。\n效果：使用 git status 查看状态。\n\n代码块：三个反引号，后面可加语言名\n\n```python\ndef hello():\n    print(\"Hello\")\n```\n\n语言名用于语法高亮，如 python、java、bash、json。\n\n# 6. 引用\n\n> 这是一段引用。\n> 可以多行。\n>\n> > 也可以嵌套。\n> > 效果：左侧会有竖线，常用于摘录、提示。\n\n# 7. 表格\n\n\n| 姓名  | 年龄  | 城市  |\n| --- | --- | --- |\n| 小明  | 18  | 北京  |\n| 小红  | 20  | 上海  |\n\n\n第二行的 --- 分隔表头和内容；冒号控制对齐：:--- 左对齐，:---: 居中，---: 右对齐。\n\n# 8. 分割线\n\n---\n\n单独一行三个 - 或 \\*\\*\\*，会渲染成一条横线。\n\n# 9. 换行与段落\n\n段落：空一行表示新段落。  \n\n强制换行：行尾加两个空格再回车，或直接空一行。\n\n很多平台也支持直接回车换行（如 Typora 默认设置），但标准 Markdown 建议用两个空格。\n\n# 10. 转义特殊字符\n\n想显示 \\*、#、\\[ 等符号本身，前面加反斜杠：\n\n\\*不是斜体\\*\n\n# 不是标题\n\n# 11. 综合示例\n\n# 项目说明\n\n这是一个 **示例项目**，支持 `Markdown`。\n\n## 功能\n\n- 快速上手\n- 支持表格\n\n## 安装\n\n```bash\nnpm install\n```\n\n> 注意：需要 Node.js 18+。\n\n\n| 命令              | 作用   |\n| --------------- | ---- |\n| `npm run dev`   | 启动开发 |\n| `npm run build` | 构建   |\n\n\n容易踩的坑：\n#、-、&gt; 后面要加空格，否则不生效。\n\n代码块要用三个反引号，不是单引号。\n\n表格的竖线数量要对齐，第二行必须有分隔符。\n\n不同平台支持有差异：任务列表、脚注、数学公式、流程图不是所有平台都支持。\n\n图片路径：本地图片用相对路径，网络图片用完整 URL。\n\n一句话总结\nMarkdown 就是“用 # 标题、\\*\\* 加粗、- 列表、&gt; 引用、反引号代码、| 表格”的纯文本写作方式。 记住最常用的 10 个符号，就能覆盖 90% 的写作场景。\n",
  },
  {
    title: "Mermaid图表语法",
    content: "Mermaid 是基于文本、类 Markdown 的绘图语法，用来在 Typora、Obsidian、GitHub、语雀等地方画流程图、时序图、ER 图等，不用拖拽，改文本就改图Mermaid。\n包裹写法：\n\n```mermaid\n这里写mermaid代码\n```\n注释：`注释内容`\n\n## 1. 流程图 flowchart\n\n开头：`flowchart` + 方向\n\n- `TD` / `TB`：从上到下（Top Down）\n- `LR`：从左到右（Left Right）\n- `RL`：从右到左\n- `BT`：从下到上\n\n节点形状：\n\n- `A[矩形]` 普通框\n- `A(圆角矩形)`\n- `A{菱形判断}`\n- `A>不对称框]`\n- `A{{圆柱形数据库}}`\n\n箭头：\n\n- `A --> B` 实线箭头\n- `A -.-> B` 虚线箭头\n- `A ==> B` 粗箭头\n- `A --|文字|--> B` 箭头上带文字\n\n示例：\n```mermaid\nflowchart TD\n    A[开始] --> B{是否登录}\n    B --是--> C[进入首页]\n    B --否--> D[跳转到登录页]\n    D -.-> B\n```\n\n分组 subgraph：\n\n```mermaid\nflowchart LR\n    subgraph 前端\n        A[Vue]\n    end\n    subgraph 后端\n        B[SpringBoot]\n    end\n    A --> B\n```\n\n```mermaid\nflowchart LR\n    A[节点A]\n    style A fill:#f9f,stroke:#333,stroke-width:2px\n```\n\n## 2. 时序图 sequenceDiagram\n\n用于接口调用、消息交互\n\n- `participant` 参与者\n- `->` 实线无箭头\n- `->>` 实线箭头（同步）\n- `-->>` 虚线箭头（返回）\n- `Note over A,B: 备注`\n\n```mermaid\nsequenceDiagram\n    participant 用户\n    participant 服务端\n    participant 数据库\n    用户->>服务端: 请求登录\n    服务端->>数据库: 查询账号\n    数据库-->>服务端: 返回结果\n    服务端-->>用户: 登录成功\n```\n\n\n## 3. ER 实体关系图 erDiagram\n\n数据库表关系\n关系符号：\n\n- `||--o{` 一对多\n- `||--||` 一对一\n- `}o--o{` 多对多\n\n\n```mermaid\nerDiagram\n    USER ||--o{ ORDER : \"拥有\"\n    ORDER ||--|{ ORDER_ITEM : \"包含\"\n    USER {\n        int id PK\n        string name\n    }\n    ORDER {\n        int id PK\n        int userId FK\n    }\n```\n\n\n## 4. 甘特图 gantt\n\n排期、项目计划\n\n\n```mermaid\ngantt\n    title 项目开发计划\n    dateFormat  YYYY-MM-DD\n    需求分析     :a1, 2026-11-01, 3d\n    开发         :a2, after a1, 5d\n    测试         :a3, after a2, 2d\n```\n\n## 5. 饼图 pie\n\n```mermaid\npie\n    title 流量来源\n    \"搜索\" : 40\n    \"直接访问\" : 30\n    \"外链\" : 30\n```\n",
  },
];
