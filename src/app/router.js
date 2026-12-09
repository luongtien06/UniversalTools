/**
 * Universal Tools - Hash-based SPA Router with GitHub Pages 404 Fallback Support
 * Supports legacy route aliasing (e.g. #/settings -> #/workspace) while preserving
 * browser back/forward history and direct refresh behavior.
 */

export const ROUTE_ALIASES = Object.freeze({
  'pdf-to-word': { target: 'pdf', focusSection: null },
  'word-to-pdf': { target: 'document', focusSection: null }
});

export class Router {
  constructor(routes = {}, options = {}) {
    this.routes = routes;
    this.aliases = options.aliases || ROUTE_ALIASES;
    this.currentRoute = 'dashboard';
    this.pendingFocusSection = null;
    this.onNavigate = null;
  }

  init(onNavigate) {
    this.onNavigate = onNavigate;

    // Check if redirected from GitHub Pages 404.html
    const searchParams = new URLSearchParams(window.location.search);
    const redirectPath = searchParams.get('p');
    if (redirectPath) {
      const cleanUrl = window.location.pathname + window.location.hash;
      window.history.replaceState(null, '', cleanUrl);
      const normalized = redirectPath.replace(/^\//, '');
      const alias = this.aliases[normalized];
      if (alias) {
        this.pendingFocusSection = alias.focusSection || null;
        window.location.hash = `#/${alias.target}`;
      } else {
        window.location.hash = `#/${normalized}`;
      }
    }

    window.addEventListener('hashchange', () => this.handleHashChange());
    this.handleHashChange();
  }

  resolveRoute(rawRouteId) {
    const cleaned = String(rawRouteId || '').replace(/^\//, '').split('?')[0] || 'dashboard';
    const alias = this.aliases[cleaned];
    if (alias && this.routes[alias.target]) {
      return {
        routeId: alias.target,
        wasAliased: true,
        focusSection: alias.focusSection || null
      };
    }
    return {
      routeId: this.routes[cleaned] ? cleaned : 'dashboard',
      wasAliased: false,
      focusSection: null
    };
  }

  handleHashChange() {
    const rawHash = window.location.hash.slice(1); // e.g. "/workspace"
    const { routeId, wasAliased, focusSection } = this.resolveRoute(rawHash);

    if (wasAliased) {
      this.pendingFocusSection = focusSection;
      // Replace current history entry so Back button returns cleanly without redirect loop
      if (typeof window !== 'undefined' && window.history?.replaceState) {
        const nextUrl = `${window.location.pathname}${window.location.search}#/${routeId}`;
        window.history.replaceState(null, '', nextUrl);
      }
    }

    this.currentRoute = routeId;

    if (typeof this.onNavigate === 'function') {
      const targetSection = this.pendingFocusSection;
      this.pendingFocusSection = null;
      this.onNavigate(this.currentRoute, { focusSection: targetSection });
    }
  }

  getRoute() {
    return this.currentRoute;
  }

  navigate(routeId) {
    const { routeId: resolved, focusSection } = this.resolveRoute(routeId);
    if (focusSection) {
      this.pendingFocusSection = focusSection;
    }
    window.location.hash = `#/${resolved}`;
  }
}
