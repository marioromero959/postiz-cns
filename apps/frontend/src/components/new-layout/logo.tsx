'use client';

/** CNS: logo de Código Norte Soluciones (reemplaza la "p" de Postiz) */
export const Logo = () => {
  return (
    <div
      className="mx-auto mt-[8px] flex h-[56px] w-[56px] min-h-[56px] min-w-[56px] items-center justify-center rounded-[14px] bg-white shadow-[0_2px_10px_rgba(14,130,236,0.25)] border border-[#0E82EC]/20"
      title="Código Norte Soluciones"
      aria-label="Código Norte Soluciones"
    >
      <img src="/cns-logo.png" alt="CNS" className="w-[44px] h-auto object-contain" />
    </div>
  );
};
