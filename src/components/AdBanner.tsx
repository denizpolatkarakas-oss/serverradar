import { ArrowRight } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { HOMEPAGE_BANNER_LAYOUT } from '../config/adSlots.ts';
import { useRouter } from '../context/RouterContext.tsx';
import { apiRequest, getClientDeviceType, safeExternalUrl } from '../lib/api.ts';
import type { AdvertisingCampaign, EntityId } from '../types/index.ts';
import { ResilientImage } from './ResilientImage.tsx';

interface AdBannerProps {
  campaign: AdvertisingCampaign | null;
}

export function AdBanner({ campaign }: AdBannerProps) {
  const { navigate } = useRouter();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const impressionTrackedRef = useRef<EntityId | null>(null);

  useEffect(() => {
    if (!campaign || String(impressionTrackedRef.current) === String(campaign.id)) return;
    const node = containerRef.current;
    if (!node) return;

    let timer: ReturnType<typeof setTimeout> | null = null;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((e) => e.isIntersecting);
        if (visible && String(impressionTrackedRef.current) !== String(campaign.id)) {
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => {
            if (String(impressionTrackedRef.current) === String(campaign.id)) return;
            impressionTrackedRef.current = campaign.id;
            apiRequest('/api/analytics/ad-event', {
              method: 'POST',
              body: JSON.stringify({
                campaign_id: campaign.id,
                event_type: 'impression',
                device_type: getClientDeviceType(),
                placement_slot: 'homepage_banner',
              }),
            }).catch(() => {});
          }, 400);
        } else if (!visible && timer) {
          clearTimeout(timer);
          timer = null;
        }
      },
      { threshold: 0.4 }
    );

    observer.observe(node);
    return () => {
      if (timer) clearTimeout(timer);
      observer.disconnect();
    };
  }, [campaign]);

  if (!campaign) {
    return null;
  }

  const handleClick = () => {
    apiRequest('/api/analytics/ad-event', {
      method: 'POST',
      body: JSON.stringify({
        campaign_id: campaign.id,
        event_type: 'click',
        device_type: getClientDeviceType(),
        placement_slot: 'homepage_banner',
      }),
    }).catch(() => {});

    const safeTarget = safeExternalUrl(campaign.target_url);
    if (safeTarget) {
      if (safeTarget.startsWith('/')) {
        navigate(safeTarget);
      } else {
        window.location.assign(safeTarget);
      }
    }
  };

  return (
    <div
      ref={containerRef}
      onClick={handleClick}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') handleClick();
      }}
      className="group relative rounded-xl overflow-hidden border border-[#D4AF37]/40 bg-[#101218] cursor-pointer transition-all duration-200 hover:border-[#D4AF37]/80"
    >
      <div className={`relative ${HOMEPAGE_BANNER_LAYOUT.desktopFrameClass}`}>
        <ResilientImage
          src={campaign.banner_image}
          alt={`${campaign.banner_title} – ${campaign.server_name} Sponsorlu Tanıtım`}
          fallbackTitle={campaign.server_name}
          width={1200}
          height={420}
          sizes="(max-width: 1024px) 100vw, 1180px"
          className={`w-full h-full ${HOMEPAGE_BANNER_LAYOUT.objectFitClass} transition-transform duration-500 group-hover:scale-[1.02]`}
        />
        <div className="absolute inset-0 bg-gradient-to-r from-[#08090D]/95 via-[#08090D]/75 to-[#08090D]/30" />

        <div className="absolute inset-0 p-6 sm:p-10 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-4">
            <span className="text-xs font-medium tracking-wider text-[#E8C966]">
              Sponsorlu Tanıtım · {campaign.server_name}
            </span>
            {campaign.is_demo && (
              <span className="text-[11px] text-[#9A958C]">Örnek Vitrin</span>
            )}
          </div>

          <div className="max-w-2xl space-y-2">
            <h3 className="font-display text-2xl sm:text-3xl font-bold text-[#F5F2EB] group-hover:text-[#E8C966] transition-colors">
              {campaign.banner_title}
            </h3>
            {campaign.banner_subtitle && (
              <p className="text-sm text-[#D1CCC2] line-clamp-2">{campaign.banner_subtitle}</p>
            )}
          </div>

          <div>
            <span className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold group-hover:bg-[#E8C966] transition-colors">
              <span>Sunucuyu İncele</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
