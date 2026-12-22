import React, { useEffect, useState } from 'react';
import type { PortfolioProject } from '../types';
import { INITIAL_PORTFOLIO_PROJECTS } from '../data/initialPortfolio';
import { fetchPublicPortalResource } from '../lib/cloudState';
import { supabase } from '../lib/supabase';
import { PublicPortfolioView } from './PublicPortfolioView';

/**
 * Isolated public route wrapper for /portfolio.
 * Fetches ONLY the public `portfolio` key via /api/public-portal and NEVER mounts
 * the private TaskHub App, ensuring zero private orders/finances/notes/CRM are loaded.
 */
export const PublicPortfolioRoute: React.FC = () => {
  const [projects, setProjects] = useState<PortfolioProject[]>(INITIAL_PORTFOLIO_PROJECTS);

  useEffect(() => {
    let mounted = true;

    (async () => {
      const portalData = await fetchPublicPortalResource<PortfolioProject[]>('portfolio');
      if (!mounted) return;
      if (Array.isArray(portalData)) {
        setProjects(portalData);
        return;
      }
      if (!supabase) return;
      const { data, error } = await supabase
        .from('taskhub_state')
        .select('data')
        .eq('key', 'portfolio')
        .maybeSingle();
      if (!mounted || error) return;
      if (data && Array.isArray(data.data)) {
        setProjects(data.data as PortfolioProject[]);
      }
    })();

    return () => {
      mounted = false;
    };
  }, []);

  return <PublicPortfolioView projects={projects} />;
};
