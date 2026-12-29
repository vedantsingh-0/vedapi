# PhysioFlow

A consumer-focused physiotherapy marketplace and managed home-physiotherapy platform.

## Project Structure

```
physioflow/
├── apps/
│   ├── web/          # React + TypeScript + Vite frontend
│   └── api/          # Node.js + TypeScript + Express backend
├── packages/         # Shared packages (created as needed)
├── package.json      # Root workspace configuration
├── tsconfig.json     # Root TypeScript configuration
└── .gitignore
```

## Technology Stack

- **Frontend**: React 18 + TypeScript + Vite + React Router + Tailwind CSS + TanStack Query + React Hook Form + Zod
- **Backend**: Node.js (22.12+ in 22.x or 24+) + TypeScript + Express.js + JWT + Prisma + PostgreSQL
- **Infrastructure**: Docker + Docker Compose

## Getting Started

### Prerequisites

- Node.js 22.12 or later in the 22.x series, or Node.js 24+
- npm >= 10.0.0

### Installation

```bash
# Install all dependencies
npm install

# Start development servers (frontend + backend)
npm run dev

# Or start individually
npm run dev:web    # Frontend on http://localhost:5173
npm run dev:api    # Backend on http://localhost:4000
```

### Available Scripts

| Command                | Description                                         |
| ---------------------- | --------------------------------------------------- |
| `npm run dev`          | Start both frontend and backend in development mode |
| `npm run dev:web`      | Start frontend development server                   |
| `npm run dev:api`      | Start backend development server                    |
| `npm run build`        | Build all workspaces for production                 |
| `npm run typecheck`    | Run TypeScript type checking across all workspaces  |
| `npm run lint`         | Run ESLint across all workspaces                    |
| `npm run format`       | Format code with Prettier                           |
| `npm run format:check` | Check code formatting                               |
| `npm run clean`        | Remove all node_modules and build outputs           |

## Environment Variables

### Frontend (apps/web/.env)

```env
VITE_API_URL=http://localhost:4000
```

### Backend (apps/api/.env)

```env
NODE_ENV=development
PORT=4000
API_URL=http://localhost:4000
WEB_URL=http://localhost:5173
```

## License

Private - All rights reserved.
