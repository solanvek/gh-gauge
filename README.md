# gh-gauge

A simple CLI & Web tool for GitHub Issue & PR analytics and activity of open source projects.

[Try it online](https://solanvek.github.io/gh-gauge/)

> [!NOTE]
> According to the [GitHub API limit](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api?apiVersion=2026-03-10) (60 requests per hour) to unauthenticated users,
> you need to log in to get higher limit (5000 requests per hour) if you reach the limit.

## Screenshot

![screenshot](https://raw.githubusercontent.com/solanvek/gh-gauge/main/docs/screenshot.png)

## CLI

### Install

Requires Node.js 22.18.0 or later.

```sh
npm install -g gh-gauge
```

Or run it directly with npx:

```sh
npx gh-gauge vitejs/vite
```

### OAuth (Optional)

gh-gauge automatically uses the OAuth credentials stored by [GitHub CLI](https://cli.github.com/).

To authenticate, run:

```sh
gh auth login
```

### Usage

```sh
gh-gauge vitejs/vite
```

Analyze the last 90 days with a daily breakdown:

```sh
gh-gauge rust-lang/rust --since 90d --daily
```

Export results as JSON or CSV:

```sh
gh-gauge facebook/react --format json > report.json
gh-gauge facebook/react --format csv > report.csv
```

See all available options:

```sh
gh-gauge --help
```

## Development

Requires [Vite+](https://viteplus.dev/).

```sh
git clone https://github.com/solanvek/gh-gauge.git
cd gh-gauge
vp install
vp dev
```

Run the CLI locally:

```sh
vp run cli vitejs/vite
```

Run tests:

```sh
vp test
```

Check formatting, linting and types:

```sh
vp check
```

Build the project:

```sh
vp run build
```

## License

[MIT](LICENSE)
