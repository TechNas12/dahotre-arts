# Dahotre Arts 🎨

Dahotre Arts is a modern, full-featured web application designed for managing the day-to-day operations of an arts business. This system includes a comprehensive Point of Sale (POS), inventory management, order tracking, and analytics dashboard.

> **Note**: This project is open-sourced and proudly owned by the [TechNas12](https://github.com/TechNas12) account.

## ✨ Features

- **📊 Dashboard & Analytics**: Get a bird's eye view of your business with interactive charts and metrics.
- **🏪 Point of Sale (POS)**: A streamlined interface for processing customer orders quickly and efficiently.
- **📦 Product Management**: Complete CRUD operations to manage your art inventory.
- **👥 Customer & User Management**: Keep track of your clientele and manage staff access.
- **🛒 Order Tracking**: End-to-end management of sales and orders.
- **💰 Expenses Tracking**: Log and categorize business expenses.
- **📄 Reports**: Generate detailed reports and insights.
- **⚙️ Settings**: Customizable business preferences.
- **🔒 Secure**: Authentication and secure data management using Supabase.

## 🚀 Tech Stack

- **Framework**: [Next.js](https://nextjs.org/) (App Router)
- **UI/Styling**: [React](https://react.dev/), [Tailwind CSS v4](https://tailwindcss.com/), [Lucide Icons](https://lucide.dev/)
- **Database & Auth**: [Supabase](https://supabase.com/)
- **Deployment**: Optimized for [Vercel](https://vercel.com/)

## 🛠️ Getting Started

### Prerequisites

- Node.js (v20+ recommended)
- A Supabase project for database and authentication

### Installation

1. **Clone the repository**:
   ```bash
   git clone https://github.com/TechNas12/dahotre-arts.git
   cd dahotre-arts
   ```

2. **Install dependencies**:
   ```bash
   npm install
   ```

3. **Set up environment variables**:
   Copy the example environment file and fill in your Supabase credentials:
   ```bash
   cp .env.example .env.local
   ```
   Add your Supabase URL and Anon Key to `.env.local`.

4. **Run the development server**:
   ```bash
   npm run dev
   ```

5. **Open the app**:
   Navigate to [http://localhost:3000](http://localhost:3000) in your browser.

### 🐳 Running with Docker

You can also run the application using Docker and Docker Compose:

1. **Production mode** (standalone build):
   ```bash
   docker compose up -d --build
   ```

2. **Development mode** (with live hot reload):
   ```bash
   docker compose --profile dev up app-dev
   ```

3. **Stop containers**:
   ```bash
   docker compose down
   ```

## 🔄 CI/CD Pipeline & Deployment

This project includes an automated GitHub Actions CI/CD workflow (`.github/workflows/ci-cd.yml`) that validates code quality, deploys to **Vercel**, and publishes Docker containers for your **Home Server**.

### 1. Dual Deployment Targets

- **▲ Vercel**:
  - Automatically runs on Pull Requests (Preview deployments) and pushes to `main` (Production deployment).
  - Configure the following repository secrets under GitHub Repo Settings > **Secrets and variables** > **Actions**:
    - `VERCEL_TOKEN`: Your Vercel Personal Access Token.
    - `VERCEL_ORG_ID`: Found in your project's `.vercel/project.json` or team settings.
    - `VERCEL_PROJECT_ID`: Found in your project settings on the Vercel dashboard.

- **🏠 Home Server (Docker via GHCR)**:
  - On every push to `main`, GitHub Actions automatically builds the multi-stage Docker image and publishes it to GitHub Container Registry:
    ```
    ghcr.io/technas12/dahotre-arts:latest
    ```
  - **Running on Home Server**:
    Simply copy `docker-compose.yml` and `.env` to your home server and run:
    ```bash
    # Pull latest prebuilt image from GHCR and start
    docker compose pull app
    docker compose up -d app
    ```
  - **Auto-Updates (Optional)**:
    - **Method A (Watchtower)**: Run a [Watchtower](https://containrrr.dev/watchtower/) container on your home server to automatically pull new images whenever GitHub Actions finishes publishing.
    - **Method B (Automated SSH in CI/CD)**: Add these GitHub repository secrets for direct SSH trigger from Actions:
      - `HOME_SERVER_HOST`: IP or domain of your home server.
      - `HOME_SERVER_USER`: SSH username (e.g. `ubuntu` or `root`).
      - `HOME_SERVER_SSH_KEY`: Private SSH key.
      - `HOME_SERVER_APP_DIR`: Path to project directory on server (default: `~/dahotre-arts`).

### 2. Build Secrets for Client Bundles (Optional)

In your GitHub repository secrets, add:
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME` (if using Cloudinary)
- `NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET` (if using Cloudinary)

## 📄 License

This project is open-source. All rights reserved by **TechNas12**.
