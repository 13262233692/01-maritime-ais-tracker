# 远洋航运船舶位置实时监控系统 (Maritime AIS Tracker)

一套完整的远洋航运船舶位置实时监控系统，基于 AIS (Automatic Identification System) 船舶自动识别系统标准协议构建。

## 系统架构

```
┌─────────────────┐    TCP    ┌──────────────────┐    WebSocket    ┌──────────────────┐
│  AIS 接收机     │ ────────▶ │  后端服务        │ ─────────────▶ │  前端 Web 界面   │
│  (硬件/NMEA)    │  AIVDM    │  (Node.js)       │   实时推送      │  (React + Mapbox)│
└─────────────────┘   报文    └────────┬─────────┘                 └──────────────────┘
                                       │
                                       │ PostGIS
                                       ▼
                                ┌──────────────┐
                                │ PostgreSQL   │
                                │ 空间数据库   │
                                └──────────────┘
```

## 技术栈

### 后端
- **Node.js** - 服务端运行环境
- **TCP Socket** - 接收 AIS 数据流
- **ITU-R M.1371 解码器** - 6-bit ASCII 负载解码
- **PostgreSQL + PostGIS** - 空间数据存储
- **WebSocket (ws)** - 实时数据推送

### 前端
- **React 18** - UI 框架
- **Mapbox GL JS** - 海图渲染引擎
- **Vite** - 构建工具

## 核心功能

### 后端
1. **NMEA 0183 AIVDM 报文解析**
   - 支持单帧和多帧（分片）消息
   - 校验和验证
   - 按 ITU-R M.1371 标准解码 6-bit ASCII 负载

2. **支持的 AIS 消息类型**
   - Type 1/2/3: Class A 位置报告
   - Type 5: 静态和航程相关数据
   - Type 18: Class B 位置报告
   - Type 19: Class B 扩展位置报告
   - Type 24: Class B 静态数据报告

3. **提取的数据字段**
   - MMSI 码（海上移动服务识别码）
   - 经纬度坐标
   - 航速 (SOG - Speed Over Ground)
   - 航向 (COG - Course Over Ground)
   - 船首向 (Heading)
   - 航行状态 (Navigation Status)
   - 旋回率 (ROT - Rate of Turn)
   - 船名、呼号、IMO 编号、船舶类型等静态信息

4. **PostGIS 空间数据库**
   - 船舶信息表（vessels）
   - 位置历史表（vessel_positions）
   - GIST 空间索引
   - 支持空间查询

5. **WebSocket 实时广播**
   - 船舶位置增量更新
   - 连接时全量快照
   - 智能节流（500ms 广播间隔）
   - 显著变化检测

### 前端
1. **高帧率船舶渲染**
   - 基于 Mapbox GL JS Symbol Layer
   - 支持数千艘船舶同时显示
   - 根据航向角 (COG) 实时旋转图标
   - 按缩放级别动态调整图标大小

2. **实时数据接收**
   - WebSocket 自动重连
   - 指数退避重连策略
   - 本地船舶状态缓存

3. **交互功能**
   - 点击船舶查看详情
   - 信息弹窗显示航速、航向等
   - 侧边栏详情面板

## 项目结构

```
maritime-ais-tracker/
├── backend/
│   ├── src/
│   │   ├── server.js          # 主服务入口
│   │   ├── aisDecoder.js      # AIS 解码器核心
│   │   ├── tcpServer.js       # TCP 服务端/客户端
│   │   ├── websocketServer.js # WebSocket 广播服务
│   │   ├── database.js        # PostGIS 数据库层
│   │   └── simulator.js       # AIS 数据模拟器
│   ├── sql/
│   │   └── schema.sql         # 数据库建表脚本
│   ├── .env                   # 环境配置
│   ├── .env.example           # 配置示例
│   └── package.json
└── frontend/
    ├── src/
    │   ├── components/
    │   │   ├── VesselMap.jsx  # 地图主组件
    │   │   ├── StatusBar.jsx  # 状态栏
    │   │   └── VesselPanel.jsx # 船舶详情面板
    │   ├── hooks/
    │   │   └── useAISWebSocket.js # WebSocket Hook
    │   ├── App.jsx
    │   ├── App.css
    │   ├── main.jsx
    │   └── index.css
    ├── .env.example
    ├── vite.config.js
    ├── index.html
    └── package.json
```

## 快速开始

### 1. 启动 AIS 模拟器（测试用）

```bash
cd backend
npm install
npm run simulator
```

模拟器将在 5002 端口启动，模拟 30 艘船舶的 AIS 报文。

### 2. 启动后端服务

```bash
cd backend
npm install
npm start
```

后端服务默认配置：
- TCP 客户端模式：连接 localhost:5002（模拟器）
- WebSocket 服务：端口 9000
- 数据库：默认禁用

### 3. 启动前端

```bash
cd frontend
npm install
npm run dev
```

访问 http://localhost:3000 查看监控界面。

**注意**：使用前需要在 `frontend/.env` 中配置有效的 Mapbox Access Token。

## 配置说明

### 后端配置 (.env)

| 变量 | 默认值 | 说明 |
|------|--------|------|
| TCP_PORT | 5000 | TCP 服务监听端口（服务端模式） |
| TCP_HOST | 0.0.0.0 | TCP 服务监听地址 |
| USE_TCP_CLIENT | false | 是否以客户端模式连接 AIS 接收机 |
| AIS_RECEIVER_HOST | - | AIS 接收机地址（客户端模式） |
| AIS_RECEIVER_PORT | - | AIS 接收机端口（客户端模式） |
| WS_PORT | 8080 | WebSocket 服务端口 |
| ENABLE_DB | false | 是否启用数据库持久化 |
| DB_HOST | localhost | PostgreSQL 地址 |
| DB_PORT | 5432 | PostgreSQL 端口 |
| DB_NAME | ais_tracker | 数据库名 |
| DB_USER | postgres | 数据库用户名 |
| DB_PASSWORD | postgres | 数据库密码 |

### 前端配置 (.env)

| 变量 | 说明 |
|------|------|
| VITE_MAPBOX_TOKEN | Mapbox Access Token |
| VITE_WS_URL | WebSocket 服务地址 |

## 数据库设置

启用数据库持久化需要：

1. 安装 PostgreSQL 和 PostGIS 扩展
2. 创建数据库并执行建表脚本：

```bash
psql -U postgres -c "CREATE DATABASE ais_tracker;"
psql -U postgres -d ais_tracker -f backend/sql/schema.sql
```

3. 在 `backend/.env` 中设置 `ENABLE_DB=true`

## AIS 协议说明

系统按照 ITU-R M.1371 标准实现 AIS 报文解码：

- **物理层**: NMEA 0183 格式串口数据流
- **数据链路层**: AIVDM 报文封装
- **表示层**: 6-bit ASCII 编码
- **应用层**: 19 种消息类型（本系统实现常用类型）

每条 AIVDM 报文格式：
```
!AIVDM,<fragment count>,<fragment number>,<message id>,<channel>,<payload>,<fill bits>*<checksum>
```

## 性能特性

- **后端**: 单实例可处理数千条/秒的 AIS 报文
- **WebSocket**: 增量更新 + 智能节流，降低带宽消耗
- **前端**: 基于 WebGL 的 Mapbox GL JS，支持数千艘船舶 60fps 渲染
- **数据库**: PostGIS 空间索引，高效空间查询

## 许可证

MIT License
