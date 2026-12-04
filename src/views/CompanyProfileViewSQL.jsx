import React from 'react';
import { settings as settingsApi } from '../api/client.js';
import ProfileModal from '../components/modals/ProfileModal.jsx';

const CompanyProfileViewSQL = ({ companyProfile, onProfileUpdate, isMasterUser, setView, previousView }) => {
  // Solo los datos que edita esta pantalla: mandar copias de otros ajustes deshacía cambios hechos en Configuración
  const handleSaveProfile = async (profileData) => {
    const savedProfile = await settingsApi.update({
      name: profileData.name || profileData.companyName,
      rnc: profileData.rnc || profileData.taxId || '',
      phone: profileData.phone || '',
      email: profileData.email || '',
      address: profileData.address || {},
      logo: profileData.logo || '',
      bankDetails: profileData.bankDetails || {},
    });

    if (onProfileUpdate) {
      onProfileUpdate(savedProfile);
    }

    return savedProfile;
  };

  return (
    <div className="space-y-6">
      <ProfileModal
        profile={companyProfile}
        onClose={() => setView(previousView || 'dashboard')}
        onSave={handleSaveProfile}
        isMasterUser={isMasterUser}
        fullPage
      />
    </div>
  );
};

export default CompanyProfileViewSQL;
