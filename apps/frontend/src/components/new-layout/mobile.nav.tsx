'use client';

import { FC } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import clsx from 'clsx';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { useMenuItem } from '@gitroom/frontend/components/layout/top.menu';

/**
 * CNS: barra de navegación de abajo para el celular (el menú lateral solo se ve en pantallas grandes).
 * Se desliza hacia los costados si no entran todos los botones.
 */
export const MobileNav: FC = () => {
  const user = useUser();
  const path = usePathname();
  const { all } = useMenuItem();
  const { billingEnabled } = useVariables();
  const items = all.filter((f) => {
    if (f.hide) return false;
    if (f.requireBilling && !billingEnabled) return false;
    if (f.name === 'Billing' && user?.isLifetime) return false;
    if (f.role) return f.role.includes(user?.role!);
    return true;
  });
  if (!user?.orgId) return null;
  return (
    <nav
      aria-label="Menú"
      className="md:hidden fixed bottom-0 start-0 end-0 z-[200] bg-newBgColorInner border-t border-newTableBorder flex overflow-x-auto px-[6px] pt-[6px] pb-[calc(6px+env(safe-area-inset-bottom))] gap-[2px] blurMe"
    >
      {items.map((item) => {
        const activo = item.path !== '#' && path.indexOf(item.path) === 0;
        const clase = clsx(
          'flex flex-col items-center justify-center gap-[2px] shrink-0 min-w-[64px] px-[6px] py-[6px] rounded-[10px] text-[10px] font-[600] whitespace-nowrap',
          activo ? 'bg-boxFocused text-textItemFocused' : 'text-textItemBlur'
        );
        const inner = (
          <>
            <span className="flex items-center justify-center h-[22px] scale-90">{item.icon}</span>
            <span>{item.name}</span>
          </>
        );
        return item.onClick ? (
          <button key={item.name} type="button" onClick={item.onClick} className={clase}>
            {inner}
          </button>
        ) : (
          <Link
            key={item.name}
            href={item.path}
            prefetch={true}
            {...(item.path.indexOf('http') === 0 ? { target: '_blank' } : {})}
            className={clase}
          >
            {inner}
          </Link>
        );
      })}
    </nav>
  );
};
