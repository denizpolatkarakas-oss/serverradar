import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { CANONICAL_ORIGIN, DEFAULT_OG_IMAGE, getSeoCollectionPageByPath } from '../../shared/seo.ts';
import { apiRequest } from '../lib/api.ts';

export interface ClientSeoOptions {
  canonicalUrl?: string | null;
  robots?: 'index, follow' | 'noindex, nofollow';
  ogType?: 'website' | 'article';
  imageUrl?: string;
  jsonLd?: Record<string, unknown> | null;
}

interface RouterContextValue {
  pathname: string;
  search: string;
  navigate: (to: string) => void;
  setSeoMeta: (title: string, description: string, options?: ClientSeoOptions) => void;
}

const RouterContext = createContext<RouterContextValue | null>(null);

function upsertMetaTag(attr: 'name' | 'property', key: string, content: string) {
  let el = document.querySelector(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function removeMetaTag(attr: 'name' | 'property', key: string) {
  const el = document.querySelector(`meta[${attr}="${key}"]`);
  if (el) el.remove();
}

export function RouterProvider({ children }: { children: React.ReactNode }) {
  const [locationState, setLocationState] = useState({
    pathname: window.location.pathname || '/',
    search: window.location.search || '',
  });

  useEffect(() => {
    const onPopState = () => {
      setLocationState({
        pathname: window.location.pathname || '/',
        search: window.location.search || '',
      });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const setSeoMeta = useCallback(
    (title: string, description: string, options?: ClientSeoOptions) => {
      document.title = title;
      const robots = options?.robots || 'index, follow';
      const imageUrl = options?.imageUrl || DEFAULT_OG_IMAGE;
      const ogType = options?.ogType || 'website';

      upsertMetaTag('name', 'description', description);
      upsertMetaTag('name', 'robots', robots);

      let resolvedCanonical: string | null = null;
      if (options?.canonicalUrl === null) {
        resolvedCanonical = null;
      } else if (typeof options?.canonicalUrl === 'string' && options.canonicalUrl.trim()) {
        resolvedCanonical = options.canonicalUrl.trim();
      } else if (robots !== 'noindex, nofollow') {
        const cleanPath =
          window.location.pathname && window.location.pathname !== '/'
            ? window.location.pathname.replace(/\/+$/, '')
            : '/';
        resolvedCanonical = `${CANONICAL_ORIGIN}${cleanPath}`;
      }

      const existingCanonical = document.querySelector('link[rel="canonical"]');
      if (resolvedCanonical) {
        if (existingCanonical) {
          existingCanonical.setAttribute('href', resolvedCanonical);
        } else {
          const link = document.createElement('link');
          link.setAttribute('rel', 'canonical');
          link.setAttribute('href', resolvedCanonical);
          document.head.appendChild(link);
        }
        upsertMetaTag('property', 'og:url', resolvedCanonical);
      } else {
        if (existingCanonical) existingCanonical.remove();
        removeMetaTag('property', 'og:url');
      }

      upsertMetaTag('property', 'og:type', ogType);
      upsertMetaTag('property', 'og:locale', 'tr_TR');
      upsertMetaTag('property', 'og:site_name', 'Server Bul');
      upsertMetaTag('property', 'og:title', title);
      upsertMetaTag('property', 'og:description', description);
      upsertMetaTag('property', 'og:image', imageUrl);
      upsertMetaTag('property', 'og:image:alt', title);

      upsertMetaTag('name', 'twitter:card', 'summary_large_image');
      upsertMetaTag('name', 'twitter:title', title);
      upsertMetaTag('name', 'twitter:description', description);
      upsertMetaTag('name', 'twitter:image', imageUrl);
      upsertMetaTag('name', 'twitter:image:alt', title);

      const existingJsonLd =
        document.getElementById('sb-jsonld') ||
        document.querySelector('script[type="application/ld+json"]');
      if (options?.jsonLd) {
        if (existingJsonLd) {
          existingJsonLd.id = 'sb-jsonld';
          existingJsonLd.setAttribute('type', 'application/ld+json');
          existingJsonLd.textContent = JSON.stringify(options.jsonLd);
        } else {
          const script = document.createElement('script');
          script.id = 'sb-jsonld';
          script.setAttribute('type', 'application/ld+json');
          script.textContent = JSON.stringify(options.jsonLd);
          document.head.appendChild(script);
        }
      } else if (options && 'jsonLd' in options && options.jsonLd === null) {
        if (existingJsonLd) existingJsonLd.remove();
      }
    },
    []
  );

  const navigate = useCallback((to: string) => {
    if (to.startsWith('http://') || to.startsWith('https://')) {
      window.open(to, '_blank', 'noopener,noreferrer');
      return;
    }
    const url = new URL(to, window.location.origin);
    window.history.pushState({}, '', url.pathname + url.search);
    setLocationState({
      pathname: url.pathname,
      search: url.search,
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  // Track real non-detail pageviews on navigation (detail views are tracked with server_id on ServerDetailPage)
  useEffect(() => {
    const path = locationState.pathname;
    if (path.startsWith('/sunucular/') && path !== '/sunucular/') {
      return;
    }
    if (path.startsWith('/admin')) {
      return;
    }
    let pageType = 'static';
    if (path === '/') pageType = 'home';
    else if (path === '/sunucular' || getSeoCollectionPageByPath(path)) pageType = 'directory';
    else if (path === '/reklam') pageType = 'advertising';

    apiRequest('/api/analytics/pageview', {
      method: 'POST',
      body: JSON.stringify({ path, page_type: pageType }),
    }).catch(() => {});
  }, [locationState.pathname]);

  return (
    <RouterContext.Provider
      value={{
        pathname: locationState.pathname,
        search: locationState.search,
        navigate,
        setSeoMeta,
      }}
    >
      {children}
    </RouterContext.Provider>
  );
}

export function useRouter(): RouterContextValue {
  const ctx = useContext(RouterContext);
  if (!ctx) {
    throw new Error('useRouter must be used inside RouterProvider');
  }
  return ctx;
}
