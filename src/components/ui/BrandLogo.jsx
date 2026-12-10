import React from 'react';
import mark from './zenda-mark.svg';

export default function BrandLogo({ className = '', alt = '' }) {
  return <img src={mark} alt={alt} className={`bg-brand ${className}`} />;
}
