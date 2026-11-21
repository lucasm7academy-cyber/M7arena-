/**
 * Crupiê atrás da ribalta. A plaquinha "DEALER" não vive mais aqui: ela é
 * parafusada na borda inferior da mesa por [PokerSurface](./PokerSurface.tsx),
 * como uma placa presa no rail.
 */
export function PokerDealer() {
  return (
    <div className="poker-dealer pointer-events-none absolute left-1/2 z-0 -translate-x-1/2">
      <img
        src="/images/poker/dealer.webp"
        alt="Crupiê da Sala M7"
        className="h-full w-full object-contain object-bottom drop-shadow-[0_12px_18px_#000]"
      />
    </div>
  );
}
