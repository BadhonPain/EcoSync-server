<div align="center">

# ♻️ EcoSync Server

**Smart Waste Collection & Recycling Platform — Backend API**

[![Live API](https://img.shields.io/badge/Live-API-16a34a?style=for-the-badge&logo=vercel&logoColor=white)](https://eco-sync-server.vercel.app/)
[![Node.js](https://img.shields.io/badge/Node.js-ESM-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org/)
[![Express](https://img.shields.io/badge/Express-5-000000?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com/)
[![MongoDB](https://img.shields.io/badge/MongoDB-Mongoose-47A248?style=for-the-badge&logo=mongodb&logoColor=white)](https://www.mongodb.com/)

<p>
  <a href="https://eco-sync-server.vercel.app/api/health"><strong>Health Check</strong></a> ·
  <a href="https://eco-sync-lac.vercel.app/"><strong>Live Client</strong></a> ·
  <a href="#-getting-started"><strong>Getting Started</strong></a>
</p>

</div>

---

## 🌍 Overview

The **EcoSync Server** powers the EcoSync platform with secure, role-aware APIs for authentication verification, pickup workflows, operator operations, payments, notifications, analytics, image uploads, and AI assistance.

It is built with Express + MongoDB and designed to work with the EcoSync Next.js client.

## 🔗 Live URLs

| Service | URL |
|---|---|
| **Server (API)** | https://eco-sync-server.vercel.app/ |
| **API Health Check** | https://eco-sync-server.vercel.app/api/health |
| **Client (Web App)** | https://eco-sync-lac.vercel.app/ |

## ✨ Core Capabilities

### 🔐 Auth & Access Control
- JWT verification (Better Auth JWKS/JWT)
- Role-based access control: `admin`, `operator`, `customer`
- Protected business routes with server-side authorization

### 🗂️ Waste Operations
- Waste category and service-area management
- Customer pickup request lifecycle (create, track, cancel before collection)
- Admin workflow: approve/assign, reject with reason, reassign, cancel, safe delete guards
- Operator workflow: schedule, collect, record actual weights, complete with recycling summary

### 💳 Payments & Integrations
- Stripe Checkout session creation and confirmation
- Stripe webhook handling with raw-body signature verification
- ImgBB image upload proxy (server-side API key)
- AI assistant chat endpoint (server-side provider key via env)

### 📊 Platform Intelligence
- Admin analytics aggregation endpoint (real DB metrics)
- Public stats endpoint for landing-page metrics
- In-app notifications for key workflow/payment events

## 🧰 Tech Stack

| Layer | Technology |
|---|---|
| Runtime | Node.js (ESM) |
| Framework | Express 5 |
| Database | MongoDB + Mongoose |
| Auth Verification | `jose` (JWT/JWKS) |
| Payments | Stripe |
| Uploads | ImgBB (server-side proxy) |
| AI Assistant | Server-side chat endpoint (env-configured model/provider) |

## 📁 Project Structure

```text
src/
  app.js                 # Express app, CORS, route mounting, error handling
  index.js               # Local server entry
  config/env.js          # Environment config
  db/mongo.js            # MongoDB/Mongoose connection (cached for serverless)
  middleware/            # Auth and error middleware
  models/                # Mongoose models
  routes/                # API route modules
  utils/                 # Shared helpers

api/
  index.js               # Vercel serverless entry
vercel.json              # Vercel routing/build config
```

## 🧭 API Overview

**Base URL (local):** `http://localhost:5000`  
**Base URL (production):** `https://eco-sync-server.vercel.app`

| Endpoint | Description |
|---|---|
| `GET /api/health` | Health check |
| `GET /api/me`, `PATCH /api/me` | Current user profile |
| `GET /api/categories`, `GET /api/categories/:slug` | Public active categories |
| `GET /api/areas` | Public active service areas |
| `POST /api/uploads/image` | Authenticated image upload (ImgBB) |
| `POST /api/assistant/chat` | AI assistant chat |
| `GET /api/stats/public` | Public platform stats |
| `/api/customer/*` | Customer request/overview endpoints |
| `/api/operator/*` | Operator workflow endpoints |
| `/api/admin/*` | Admin management + analytics endpoints |
| `POST /api/payments/create-checkout-session` | Stripe checkout session |
| `POST /api/payments/webhook` | Stripe webhook (signature verified) |
| `GET /api/notifications` | In-app notifications |

> Most business endpoints require `Authorization: Bearer <JWT>` issued by the EcoSync client (Better Auth).

## 🚀 Getting Started

### Prerequisites

- Node.js 18+ (recommended: latest LTS)
- npm
- MongoDB connection string
- EcoSync client URL (for JWT/JWKS + CORS)

### 1. Clone & Install

```bash
git clone <your-server-repo-url>
cd EcoSync-server
npm install
```

### 2. Configure Environment Variables

Create a `.env` file in the server root (do **not** commit it). Use `.env.example` as a template.

```env
PORT=5000
NODE_ENV=development

MONGODB_URI=
DB_NAME=ecosync-db

# EcoSync client URL (used for JWT/JWKS and CORS)
BETTER_AUTH_URL=http://localhost:3000
CLIENT_URL=http://localhost:3000
# CORS_ORIGINS=http://localhost:3000,https://your-client.vercel.app

JWT_ISSUER=ecosync-client
JWT_AUDIENCE=ecosync-api

# Stripe
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
STRIPE_CURRENCY=usd

# Image uploads
IMGBB_API_KEY=

# AI assistant
GEMINI_API_KEY=
GEMINI_MODEL=
```

### 3. Run the Server

```bash
npm run dev
```

API runs at: **http://localhost:5000**

## 📜 Available Scripts

```bash
npm run dev             # Start server in watch mode
npm start               # Start production server
npm run seed:categories # Seed waste categories
npm run seed:areas      # Seed service areas
```

## ☁️ Deployment (Vercel)

The server includes a Vercel serverless setup:

- `api/index.js` — serverless handler
- `vercel.json` — route/build configuration

**Production API:** https://eco-sync-server.vercel.app/

### Stripe Webhook (Production)

Configure the Stripe webhook endpoint to:

```text
https://eco-sync-server.vercel.app/api/payments/webhook
```

Use the matching `STRIPE_WEBHOOK_SECRET` in your deployment environment.

## 🔒 Security Notes

- `.env` files are ignored by Git (`.env*`, except `.env.example`) — never commit secrets.
- No secrets are hardcoded in source; credentials/keys are loaded from environment variables.
- Protected routes require JWT authentication and role checks.
- Stripe webhook requests are verified using raw body signature validation.
- Image uploads are proxied through the server so third-party upload keys are not exposed to the browser.

## 🤝 Related Repository

- **EcoSync Client (Next.js):** https://eco-sync-lac.vercel.app/

---

<div align="center">
  Powering reliable, secure, and transparent waste management workflows.
</div>
