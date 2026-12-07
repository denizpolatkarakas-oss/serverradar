import type { AnchorHTMLAttributes, MouseEvent } from 'react';
import { useRouter } from '../context/RouterContext.tsx';

export interface AppLinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  to: string;
}

function isModifiedEvent(event: MouseEvent<HTMLAnchorElement>): boolean {
  return Boolean(event.metaKey || event.altKey || event.ctrlKey || event.shiftKey);
}

export function AppLink({ to, onClick, target, download, ...rest }: AppLinkProps) {
  const { navigate } = useRouter();

  const handleClick = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented) return;
    if (e.button !== 0 || isModifiedEvent(e)) return;
    if (target && target !== '_self') return;
    if (download !== undefined) return;
    if (/^(https?:|mailto:|tel:|\/\/)/i.test(to)) return;

    e.preventDefault();
    navigate(to);
  };

  return <a href={to} target={target} download={download} onClick={handleClick} {...rest} />;
}
