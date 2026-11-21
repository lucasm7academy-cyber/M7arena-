/**
 * Essência na mesa = o MESMO ícone do site (Blue Essence, `/images/be-icon.png`,
 * usado pelo `MCIcon` no header e no Perfil). A mesa não desenha moeda própria:
 * reaproveitar o ícone oficial evita duas linguagens para a mesma moeda.
 */
import { MCIcon } from '../../../../components/ui/MCIcon';

interface EssenceIconProps {
  size?: number;
  className?: string;
}

export function EssenceIcon({ size = 14, className = '' }: EssenceIconProps) {
  return <MCIcon size={size} className={className} />;
}
