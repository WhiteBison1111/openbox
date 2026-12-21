import React from 'react';
import * as Icons from 'lucide-react';

interface IconProps {
  name: string;
  className?: string;
  strokeWidth?: number;
  style?: React.CSSProperties;
}

export const DynamicIcon: React.FC<IconProps> = ({
  name,
  className = 'w-4 h-4',
  strokeWidth = 1.85,
  style,
}) => {
  const IconComp = (Icons as unknown as Record<string, React.ComponentType<any>>)[name] ?? Icons.Wrench;
  return <IconComp className={className} strokeWidth={strokeWidth} style={style} />;
};
