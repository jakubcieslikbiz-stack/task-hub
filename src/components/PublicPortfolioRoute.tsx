import React, { useEffect, useState } from 'react';
import type { PortfolioProject } from '../types';
import { INITIAL_PORTFOLIO_PROJECTS } from '../data/initialPortfolio';
import { supabase } from '../lib/supabase';
import { PublicPortfolioView } from './PublicPortfolioView';

/**
 * Isolated public route wrapper for /portfolio.
 * Fetches ONLY the public `portfolio` key from Supabase and NEVER mounts
 * the private TaskHub App, ensuring zero private orders/finances/notes are loaded.
 */
export const PublicPortfolioRoute: React.FC = () => {
  const [projects, setProjects] = useState<PortfolioProject[]>(INITIAL_PORTFOLIO_PROJECTS);

  useEffect(() => {
    if (!supabase) return;
    let mounted = true;

    supabase
      .from('taskhub_state')
      .select('data')
      .eq('key', 'portfolio')
      .maybeSingle()
      .then(({ data, error }) => {
        if (!mounted || error) return;
        if (data && Array.isArray(data.data)) {
          setProjects(data.data as PortfolioProject[]);
        }
      });

    return () => {
      mounted = false;
    };
  }, []);

  return <PublicPortfolioView projects={projects} />;
};
