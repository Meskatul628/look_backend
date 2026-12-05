import { NextFunction, Request, Response } from 'express';

interface RouteCounter {
  method: string;
  path: string;
  status: number;
  count: number;
}

class MetricsRegistry {
  private readonly httpCounters = new Map<string, RouteCounter>();
  private totalHttpRequests = 0;
  private totalHttpErrors = 0;
  private totalDurationMs = 0;
  private activeSockets = 0;
  private readonly startedAtMs = Date.now();

  recordHttpRequest(method: string, routePath: string, status: number, durationMs: number): void {
    this.totalHttpRequests += 1;
    if (status >= 500) {
      this.totalHttpErrors += 1;
    }
    this.totalDurationMs += Math.max(0, durationMs);

    const key = `${method}:${routePath}:${status}`;
    const existing = this.httpCounters.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      this.httpCounters.set(key, { method, path: routePath, status, count: 1 });
    }
  }

  setActiveSockets(count: number): void {
    this.activeSockets = Math.max(0, count);
  }

  incrementActiveSockets(): void {
    this.activeSockets += 1;
  }

  decrementActiveSockets(): void {
    this.activeSockets = Math.max(0, this.activeSockets - 1);
  }

  getSnapshot() {
    const uptimeSeconds = Math.floor((Date.now() - this.startedAtMs) / 1000);
    return {
      uptimeSeconds,
      totalHttpRequests: this.totalHttpRequests,
      totalHttpErrors: this.totalHttpErrors,
      averageLatencyMs:
        this.totalHttpRequests > 0
          ? Number((this.totalDurationMs / this.totalHttpRequests).toFixed(2))
          : 0,
      activeSockets: this.activeSockets,
      memoryRssBytes: process.memoryUsage().rss,
    };
  }

  toPrometheusText(): string {
    const snap = this.getSnapshot();
    const lines = [
      '# HELP tuki_process_uptime_seconds Process uptime in seconds',
      '# TYPE tuki_process_uptime_seconds gauge',
      `tuki_process_uptime_seconds ${snap.uptimeSeconds}`,
      '# HELP tuki_http_requests_total Total HTTP requests processed',
      '# TYPE tuki_http_requests_total counter',
      `tuki_http_requests_total ${snap.totalHttpRequests}`,
      '# HELP tuki_http_errors_total Total 5xx HTTP responses',
      '# TYPE tuki_http_errors_total counter',
      `tuki_http_errors_total ${snap.totalHttpErrors}`,
      '# HELP tuki_http_request_duration_ms_sum Cumulative HTTP request duration in ms',
      '# TYPE tuki_http_request_duration_ms_sum counter',
      `tuki_http_request_duration_ms_sum ${Math.round(this.totalDurationMs)}`,
      '# HELP tuki_socket_active_connections Current connected Socket.IO clients',
      '# TYPE tuki_socket_active_connections gauge',
      `tuki_socket_active_connections ${snap.activeSockets}`,
      '# HELP tuki_process_resident_memory_bytes Process resident memory RSS in bytes',
      '# TYPE tuki_process_resident_memory_bytes gauge',
      `tuki_process_resident_memory_bytes ${snap.memoryRssBytes}`,
    ];

    for (const item of this.httpCounters.values()) {
      lines.push(
        `tuki_http_requests_by_route_total{method="${item.method}",path="${item.path}",status="${item.status}"} ${item.count}`,
      );
    }

    return `${lines.join('\n')}\n`;
  }
}

export const metricsRegistry = new MetricsRegistry();

export function metricsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const start = Date.now();
  res.on('finish', () => {
    const routePath =
      typeof req.route?.path === 'string' ? `${req.baseUrl}${req.route.path}` : req.path;
    metricsRegistry.recordHttpRequest(req.method, routePath, res.statusCode, Date.now() - start);
  });
  next();
}
