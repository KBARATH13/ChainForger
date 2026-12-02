import { useState, useMemo, useEffect } from 'react';
import { Rocket, RefreshCw, Ban } from 'lucide-react';
import { deployNetwork, fetchUserQuota } from '../services/networkService';
import PublicNetwork from '../components/Networks/PublicNetwork';
import PrivateNetwork from '../components/Networks/PrivateNetwork';
import ConsortiumNetwork from '../components/Networks/ConsortiumNetwork';
import NetworkQuotaBar from '../components/Networks/NetworkQuotaBar';
import { NetworkNameInput, ConnectionSettings } from '../components/Networks/CoreNetworkInputs';
import NetworkPreviewBox from '../components/Networks/NetworkPreviewBox';
import NotificationBanner from '../components/NotificationBanner';
import './NetworkConfigView.css';

const createNetworkId = (name) =>
  name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48);

const TEMPLATE_TITLES = {
  public: 'Public network',
  private: 'Private network',
  consortium: 'Consortium starter'
};

export default function NetworkConfigView({
  onDeployStart,
  onDeployEnd,
  onDeploySuccess,
  userPermissions,
  userTier
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [successMsg, setSuccessMsg] = useState(null);
  const [quota, setQuota] = useState(null);
  const [deploymentMethod, setDeploymentMethod] = useState('quick');

  const setAdvancedFormData = (update) => {
    setDeploymentMethod('advanced');
    setFormData(update);
  };

  const loadQuota = () => {
    fetchUserQuota().then(setQuota).catch(() => {});
  };

  useEffect(() => {
    loadQuota();
  }, []);

  // Active Template Archetype: 'public' | 'private' | 'consortium'
  const [activeTemplate, setActiveTemplate] = useState('public');
  const [isIdCustomized, setIsIdCustomized] = useState(false);

  const isCategoryFull = Boolean(
    quota?.used &&
    quota?.limits &&
    quota.used[activeTemplate] >= quota.limits[activeTemplate]
  );
  const isTotalFull = Boolean(
    quota?.used &&
    quota?.limits &&
    quota.used.total >= quota.limits.total
  );
  const isPermissionBlocked = userTier === 'tier3_member' && userPermissions?.canCreateNetwork === false;
  const activeQuickDeployment = quota?.activeQuickDeployment || null;
  const isQuickDeploymentBlocked = deploymentMethod === 'quick' && Boolean(activeQuickDeployment);
  const isDeployBlocked = isCategoryFull || isTotalFull || isPermissionBlocked || isQuickDeploymentBlocked;

  // Unified Form Configuration State
  const [formData, setFormData] = useState({
    networkName: '',
    networkId: '',
    port: 8545,
    chainId: 31338,
    blockTime: 2,
    driverType: 'anvil', // 'anvil' | 'docker' | 'geth'

    // 1. Public Customizer Parameters
    consensus: 'instant',
    nativeName: 'ChainForger Ether',
    nativeSymbol: 'CFE',
    faucetInitialFunding: 10000,
    enableFT: true,
    tokenName: 'ChainForger Governance',
    tokenSymbol: 'CFG',
    tokenDecimals: 18,
    initialSupply: 1000000,
    enableNFT: true,
    nftName: 'Enterprise Proof-of-Asset',
    nftSymbol: 'EPOA',
    nftPolicy: 'STRICT_UNIQUE',
    nftMaxSupply: 1000,
    blockGasLimit: '30000000',
    baseFee: 1,

    // 2. Private Customizer Parameters
    participantCount: 1,
    zeroGasMode: false,
    privateStateEncryption: false,
    strictWhitelist: false,

    // 3. Consortium Customizer Parameters
    hybridMode: 'isolated',
    crossModulePermissions: false,
    validatorSignerCount: 1
  });

  const handleTemplateSwitch = (template) => {
    setActiveTemplate(template);
    setDeploymentMethod('quick');
    if (template === 'public') {
      setFormData((prev) => ({
        ...prev,
        port: 8545,
        chainId: 31338,
        blockTime: 2,
        driverType: 'anvil',
        consensus: 'instant',
        zeroGasMode: false
      }));
    } else if (template === 'private') {
      setFormData((prev) => ({
        ...prev,
        port: 8550,
        chainId: 1337,
        blockTime: 1,
        driverType: 'docker',
        consensus: 'clique',
        participantCount: 1,
        zeroGasMode: true
      }));
    } else if (template === 'consortium') {
      setFormData((prev) => ({
        ...prev,
        port: 8552,
        chainId: 2026,
        blockTime: 3,
        driverType: 'docker',
        consensus: 'clique',
        participantCount: 1,
        validatorSignerCount: 1,
        zeroGasMode: true,
        crossModulePermissions: false
      }));
    }
  };

  // Live Genesis / Config Preview calculation
  const livePreview = useMemo(() => {
    return JSON.stringify(
      {
        networkId: formData.networkId,
        templateCategory: activeTemplate,
        engine: {
          driver: formData.driverType,
          consensus: formData.consensus,
          chainId: parseInt(formData.chainId),
          port: parseInt(formData.port),
          blockTime: parseInt(formData.blockTime)
        },
        gasAndFees: {
          gasLimit: formData.blockGasLimit,
          zeroGasMode: formData.zeroGasMode,
          baseFeeGwei: formData.zeroGasMode ? 0 : Number(formData.baseFee),
          ...(activeTemplate !== 'public' ? { minimumGasPriceWei: '1' } : {})
        },
        nativeCurrency: {
          name: formData.nativeName,
          symbol: formData.nativeSymbol,
          faucetAllocationPerAccount: formData.faucetInitialFunding
        },
        assetLayer: activeTemplate === 'public' ? {
          fungibleToken: formData.enableFT
            ? {
                name: formData.tokenName,
                symbol: formData.tokenSymbol,
                initialSupply: parseInt(formData.initialSupply),
                decimals: parseInt(formData.tokenDecimals)
              }
            : null,
          nonFungibleToken: formData.enableNFT
            ? {
                name: formData.nftName,
                symbol: formData.nftSymbol,
                policy: formData.nftPolicy,
                maxSupply: parseInt(formData.nftMaxSupply)
              }
            : null
        } : {
          fungibleToken: null,
          nonFungibleToken: null
        },
        topology:
          activeTemplate === 'public'
            ? { mode: 'open-access-nodes' }
            : activeTemplate === 'private'
            ? {
                participatingEntities: parseInt(formData.participantCount),
                isolation: 'dedicated-docker-bridge-and-volume',
                privateStateEncryption: 'unavailable',
                strictWhitelist: 'unavailable'
              }
            : {
                hybridArchitecture: 'unavailable',
                blockApproval: 'clique-protocol-signer-rules',
                crossModulePermissions: 'unavailable',
                validatorSigners: parseInt(formData.validatorSignerCount)
              }
      },
      null,
      2
    );
  }, [formData, activeTemplate]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const networkId = createNetworkId(formData.networkId || formData.networkName);
    if (!networkId) {
      setError('Enter a network name with at least one English letter or number.');
      return;
    }

    if (isPermissionBlocked) {
      setError('Permission Denied: Your Tier 3 account does not have permission to deploy networks. Contact your workspace administrator to delegate network creation.');
      return;
    }

    if (isQuickDeploymentBlocked) {
      setError(
        `Quick deployment "${activeQuickDeployment.networkId}" is already running. Stop that ${activeQuickDeployment.templateCategory} network before starting another quick public, private, or consortium deployment, or open Advanced settings to deploy a customized network.`
      );
      return;
    }

    if (isTotalFull) {
      setError(`Account Quota Reached: You have reached the maximum total quota of ${quota.limits.total} active networks across all categories (3 Public, 3 Private, 3 Consortium). To create a new network, please stop an unused network or delete an existing network from your Active Networks dashboard.`);
      return;
    }

    if (isCategoryFull) {
      const catName = activeTemplate.charAt(0).toUpperCase() + activeTemplate.slice(1);
      setError(`Category Limit Reached: You already have ${quota.used[activeTemplate]}/${quota.limits[activeTemplate]} active ${catName} networks. You cannot create more than 3 ${catName} networks regardless of available slots in other network categories. To create a new ${catName} network, please stop an unused ${catName} network or delete an existing ${catName} network from your Active Networks dashboard.`);
      return;
    }

    setLoading(true);
    if (onDeployStart) onDeployStart();
    setError(null);
    setSuccessMsg(null);

    try {
      const payload = {
        networkId,
        deploymentMethod,
        templateCategory: activeTemplate,
        type: formData.driverType,
        consensus: formData.consensus,
        port: parseInt(formData.port),
        chainId: parseInt(formData.chainId),
        blockTime: parseInt(formData.blockTime),
        participantCount: parseInt(
          activeTemplate === 'consortium'
            ? formData.validatorSignerCount
            : formData.participantCount
        ),
        validatorSignerCount: parseInt(
          activeTemplate === 'consortium'
            ? formData.validatorSignerCount
            : formData.participantCount
        ),
        nativeCurrency: {
          name: formData.nativeName,
          symbol: formData.nativeSymbol,
          faucetInitialFunding: parseInt(formData.faucetInitialFunding)
        },
        tokenSettings: activeTemplate === 'public' ? {
          enabled: formData.enableFT,
          name: formData.tokenName,
          symbol: formData.tokenSymbol,
          initialSupply: parseInt(formData.initialSupply),
          decimals: parseInt(formData.tokenDecimals)
        } : { enabled: false },
        nftSettings: activeTemplate === 'public' ? {
          enabled: formData.enableNFT,
          name: formData.nftName,
          symbol: formData.nftSymbol,
          policy: formData.nftPolicy,
          maxSupply: parseInt(formData.nftMaxSupply)
        } : { enabled: false },
        gasParameters: {
          blockGasLimit: formData.blockGasLimit,
          baseFee: formData.zeroGasMode ? 0 : Number(formData.baseFee),
          zeroGasMode: formData.zeroGasMode
        },
        interopRules: {}
      };

      const result = await deployNetwork(payload);
      const displayName = (formData.networkName || networkId).trim();
      const templateTitle = TEMPLATE_TITLES[activeTemplate] || activeTemplate;
      setSuccessMsg(`Your ${templateTitle.toLowerCase()} "${displayName}" is running.`);
      loadQuota();
      if (onDeploySuccess) onDeploySuccess(result);
    } catch (err) {
      setError(err.message || 'Failed to initialize and deploy network instance.');
    } finally {
      setLoading(false);
      if (onDeployEnd) onDeployEnd();
    }
  };

  return (
    <div className="config-wrapper">
      {/* Header */}
      <div className="config-header">
        <h2 className="config-title">
          <Rocket className="text-[#39ff14]" size={28} />
          Deploy a blockchain network
        </h2>
        <p className="config-desc">
          Choose what you need and give your network a name. We’ve selected sensible defaults; technical options are available if you want them.
        </p>
      </div>

      {/* Quota Overview, Archetype Tabs & Limit Banners */}
      <NetworkQuotaBar
        quota={quota}
        activeTemplate={activeTemplate}
        onSelectTemplate={handleTemplateSwitch}
        isPermissionBlocked={isPermissionBlocked}
        isTotalFull={isTotalFull}
        isCategoryFull={isCategoryFull}
        activeQuickDeployment={activeQuickDeployment}
        isQuickDeploymentBlocked={isQuickDeploymentBlocked}
      />

      {/* Submission Feedback Notifications */}
      {error && (
        <NotificationBanner
          type="error"
          title="We couldn’t create your network"
          message={error}
          onClose={() => setError(null)}
        />
      )}

      {successMsg && (
        <NotificationBanner
          type="success"
          title="Network starting"
          message={successMsg}
          onClose={() => setSuccessMsg(null)}
        />
      )}

      {/* Main Network Configuration Form */}
      <form onSubmit={handleSubmit} className="config-form">
        {/* Network Primary Name Input */}
        <NetworkNameInput
          formData={formData}
          setFormData={setFormData}
          isIdCustomized={isIdCustomized}
          createNetworkId={createNetworkId}
        />

        {/* Collapsible Advanced Parameters */}
        <details
          className="advanced-config"
          onToggle={(event) => {
            if (event.currentTarget.open) setDeploymentMethod('advanced');
          }}
        >
          <summary>
            <span>Advanced settings</span>
            <small>Optional network and asset configuration</small>
          </summary>
          <div className="advanced-config-content">
            {/* Core Connection Settings (Internal ID, Chain ID, RPC Port) */}
            <ConnectionSettings
              formData={formData}
              setFormData={setAdvancedFormData}
              setIsIdCustomized={setIsIdCustomized}
              createNetworkId={createNetworkId}
            />

            {/* Template Archetype Customizers */}
            {activeTemplate === 'public' && (
              <PublicNetwork formData={formData} setFormData={setAdvancedFormData} />
            )}
            {activeTemplate === 'private' && (
              <PrivateNetwork formData={formData} setFormData={setAdvancedFormData} />
            )}
            {activeTemplate === 'consortium' && (
              <ConsortiumNetwork formData={formData} setFormData={setAdvancedFormData} />
            )}

            {/* Live Configuration JSON Preview Box */}
            <NetworkPreviewBox livePreview={livePreview} />
          </div>
        </details>

        {/* Deploy Action Button */}
        <button
          type="submit"
          disabled={loading || isDeployBlocked}
          className={`config-submit-btn mt-6 ${isDeployBlocked ? 'opacity-50 cursor-not-allowed' : ''}`}
          title={
            isPermissionBlocked
              ? 'Network creation is restricted for your Tier 3 account'
              : isQuickDeploymentBlocked
              ? `Stop quick deployment ${activeQuickDeployment.networkId} or use Advanced settings`
              : isDeployBlocked
              ? `Quota limit reached for ${activeTemplate} networks (3/3). Stop or delete an existing network to continue.`
              : 'Deploy network'
          }
        >
          {loading ? (
            <>
              <RefreshCw size={18} className="animate-spin" />
              <span>Creating your network...</span>
            </>
          ) : isPermissionBlocked ? (
            <>
              <Ban size={18} className="text-[#f87171]" />
              <span>Deployment Restricted &mdash; Requires Workspace Owner Permission</span>
            </>
          ) : isQuickDeploymentBlocked ? (
            <>
              <Ban size={18} className="text-[#f87171]" />
              <span>Stop the running quick deployment or open Advanced settings</span>
            </>
          ) : isDeployBlocked ? (
            <>
              <Ban size={18} className="text-[#f87171]" />
              <span>Quota Limit Reached ({quota?.used?.[activeTemplate] || 3}/3) — Stop or Delete an Active Network</span>
            </>
          ) : (
            <>
              <Rocket size={18} />
              <span>Deploy network</span>
            </>
          )}
        </button>
      </form>
    </div>
  );
}
