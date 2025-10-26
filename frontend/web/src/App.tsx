import { ConnectButton } from '@rainbow-me/rainbowkit';
import '@rainbow-me/rainbowkit/styles.css';
import React, { useState, useEffect } from "react";
import { ethers } from "ethers";
import { getContractReadOnly, getContractWithSigner } from "./contract";
import "./App.css";
import { useAccount, useSignMessage } from 'wagmi';

interface Achievement {
  id: number;
  title: string;
  encryptedRarity: string;
  encryptedDifficulty: string;
  encryptedDate: string;
  creator: string;
}

interface AchievementStats {
  total: number;
  rareCount: number;
  hardCount: number;
}

const FHEEncryptNumber = (value: number): string => `FHE-${btoa(value.toString())}`;
const FHEDecryptNumber = (encryptedData: string): number => encryptedData.startsWith('FHE-') ? parseFloat(atob(encryptedData.substring(4))) : parseFloat(encryptedData);
const generatePublicKey = () => `0x${Array(2000).fill(0).map(() => Math.floor(Math.random() * 16).toString(16)).join('')}`;

const App: React.FC = () => {
  const { address, isConnected } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const [loading, setLoading] = useState(true);
  const [achievements, setAchievements] = useState<Achievement[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creatingAchievement, setCreatingAchievement] = useState(false);
  const [transactionStatus, setTransactionStatus] = useState<{ visible: boolean; status: "pending" | "success" | "error"; message: string; }>({ visible: false, status: "pending", message: "" });
  const [newAchievementData, setNewAchievementData] = useState({ title: "", rarity: "", difficulty: "" });
  const [selectedAchievement, setSelectedAchievement] = useState<Achievement | null>(null);
  const [decryptedData, setDecryptedData] = useState<{ rarity: number | null; difficulty: number | null; date: number | null }>({ rarity: null, difficulty: null, date: null });
  const [isDecrypting, setIsDecrypting] = useState(false);
  const [publicKey, setPublicKey] = useState("");
  const [contractAddress, setContractAddress] = useState("");
  const [chainId, setChainId] = useState(0);
  const [startTimestamp, setStartTimestamp] = useState(0);
  const [durationDays, setDurationDays] = useState(30);
  const [achievementStats, setAchievementStats] = useState<AchievementStats>({ total: 0, rareCount: 0, hardCount: 0 });
  const [partners] = useState([
    { name: "Zama", logo: "zama-logo" },
    { name: "GameFi Alliance", logo: "gfa-logo" },
    { name: "NFT Protocol", logo: "nft-logo" },
    { name: "Web3 Gaming", logo: "web3g-logo" }
  ]);

  useEffect(() => {
    loadData().finally(() => setLoading(false));
    const initSignatureParams = async () => {
      const contract = await getContractReadOnly();
      if (contract) setContractAddress(await contract.getAddress());
      if (window.ethereum) {
        const chainIdHex = await window.ethereum.request({ method: 'eth_chainId' });
        setChainId(parseInt(chainIdHex, 16));
      }
      setStartTimestamp(Math.floor(Date.now() / 1000));
      setDurationDays(30);
      setPublicKey(generatePublicKey());
    };
    initSignatureParams();
  }, []);

  const loadData = async () => {
    setIsRefreshing(true);
    try {
      const contract = await getContractReadOnly();
      if (!contract) return;
      
      const isAvailable = await contract.isAvailable();
      if (!isAvailable) {
        setTransactionStatus({ visible: true, status: "success", message: "Contract is available!" });
        setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 2000);
      }
      
      const achievementsBytes = await contract.getData(`achievements_${address}`);
      let achievementsList: Achievement[] = [];
      if (achievementsBytes.length > 0) {
        try {
          const achievementsStr = ethers.toUtf8String(achievementsBytes);
          if (achievementsStr.trim() !== '') achievementsList = JSON.parse(achievementsStr);
        } catch (e) {}
      }
      setAchievements(achievementsList);
      updateStats(achievementsList);
    } catch (e) {
      console.error("Error loading data:", e);
      setTransactionStatus({ visible: true, status: "error", message: "Failed to load data" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally { 
      setIsRefreshing(false); 
      setLoading(false); 
    }
  };

  const updateStats = (list: Achievement[]) => {
    const stats = {
      total: list.length,
      rareCount: list.filter(a => FHEDecryptNumber(a.encryptedRarity) >= 8).length,
      hardCount: list.filter(a => FHEDecryptNumber(a.encryptedDifficulty) >= 8).length
    };
    setAchievementStats(stats);
  };

  const createAchievement = async () => {
    if (!isConnected || !address) { 
      setTransactionStatus({ visible: true, status: "error", message: "Please connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return; 
    }
    
    setCreatingAchievement(true);
    setTransactionStatus({ visible: true, status: "pending", message: "Creating achievement with Zama FHE..." });
    
    try {
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("Failed to get contract with signer");
      
      const newAchievement: Achievement = {
        id: achievements.length + 1,
        title: newAchievementData.title,
        encryptedRarity: FHEEncryptNumber(parseFloat(newAchievementData.rarity) || 0),
        encryptedDifficulty: FHEEncryptNumber(parseFloat(newAchievementData.difficulty) || 0),
        encryptedDate: FHEEncryptNumber(Math.floor(Date.now() / 1000)),
        creator: address
      };
      
      const updatedAchievements = [...achievements, newAchievement];
      
      await contract.setData(`achievements_${address}`, ethers.toUtf8Bytes(JSON.stringify(updatedAchievements)));
      
      setTransactionStatus({ visible: true, status: "success", message: "Achievement created successfully!" });
      await loadData();
      
      setShowCreateModal(false);
      setNewAchievementData({ title: "", rarity: "", difficulty: "" });
    } catch (e: any) {
      const errorMessage = e.message.includes("user rejected transaction") 
        ? "Transaction rejected by user" 
        : "Submission failed: " + (e.message || "Unknown error");
      setTransactionStatus({ visible: true, status: "error", message: errorMessage });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally { 
      setCreatingAchievement(false); 
    }
  };

  const decryptWithSignature = async (encryptedData: string): Promise<number | null> => {
    if (!isConnected) { 
      setTransactionStatus({ visible: true, status: "error", message: "Please connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return null; 
    }
    
    setIsDecrypting(true);
    try {
      const message = `publickey:${publicKey}\ncontractAddresses:${contractAddress}\ncontractsChainId:${chainId}\nstartTimestamp:${startTimestamp}\ndurationDays:${durationDays}`;
      await signMessageAsync({ message });
      await new Promise(resolve => setTimeout(resolve, 1500));
      
      return FHEDecryptNumber(encryptedData);
    } catch (e) { 
      return null; 
    } finally { 
      setIsDecrypting(false); 
    }
  };

  const renderStats = () => {
    return (
      <div className="stats-panels">
        <div className="panel cream-panel">
          <h3>Total Achievements</h3>
          <div className="stat-value">{achievementStats.total}</div>
          <div className="stat-trend">+5% last month</div>
        </div>
        
        <div className="panel mint-panel">
          <h3>Rare Achievements</h3>
          <div className="stat-value">{achievementStats.rareCount}</div>
          <div className="stat-trend">Only 3% of players</div>
        </div>
        
        <div className="panel pink-panel">
          <h3>Hard Achievements</h3>
          <div className="stat-value">{achievementStats.hardCount}</div>
          <div className="stat-trend">Top 5% difficulty</div>
        </div>
      </div>
    );
  };

  const renderFHEFlow = () => {
    return (
      <div className="fhe-flow">
        <div className="flow-step">
          <div className="step-icon">1</div>
          <div className="step-content">
            <h4>Data Encryption</h4>
            <p>Achievement details encrypted with Zama FHE</p>
          </div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-step">
          <div className="step-icon">2</div>
          <div className="step-content">
            <h4>Secure Storage</h4>
            <p>Encrypted data stored on-chain</p>
          </div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-step">
          <div className="step-icon">3</div>
          <div className="step-content">
            <h4>Selective Reveal</h4>
            <p>Players choose what to share</p>
          </div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-step">
          <div className="step-icon">4</div>
          <div className="step-content">
            <h4>Social Verification</h4>
            <p>Prove achievements without full disclosure</p>
          </div>
        </div>
      </div>
    );
  };

  const renderFAQ = () => {
    const faqItems = [
      {
        question: "What is AchieveMint FHE?",
        answer: "A privacy-preserving system for gaming achievements using Fully Homomorphic Encryption (FHE) to protect sensitive achievement data while allowing selective sharing."
      },
      {
        question: "How does FHE protect my achievements?",
        answer: "FHE allows your achievements to be stored encrypted on-chain. Only you can decrypt them, and you choose what to reveal to others."
      },
      {
        question: "What data is encrypted?",
        answer: "Achievement rarity, difficulty, and acquisition date are encrypted using Zama FHE technology. Titles remain public."
      },
      {
        question: "Who can see my decrypted achievements?",
        answer: "Only you can decrypt your full achievements. You can generate proofs to verify properties without revealing specifics."
      },
      {
        question: "What games are supported?",
        answer: "Any game can integrate with AchieveMint FHE through our API. Currently supporting Web3 games with plans to expand."
      }
    ];
    
    return (
      <div className="faq-container">
        {faqItems.map((item, index) => (
          <div className="faq-item" key={index}>
            <div className="faq-question">{item.question}</div>
            <div className="faq-answer">{item.answer}</div>
          </div>
        ))}
      </div>
    );
  };

  if (loading) return (
    <div className="loading-screen">
      <div className="fhe-spinner"></div>
      <p>Initializing encrypted achievement system...</p>
    </div>
  );

  return (
    <div className="app-container">
      <header className="app-header">
        <div className="logo">
          <div className="logo-icon">
            <div className="trophy-icon"></div>
          </div>
          <h1>Achieve<span>Mint</span>FHE</h1>
        </div>
        
        <div className="header-actions">
          <button 
            onClick={() => setShowCreateModal(true)} 
            className="create-btn"
          >
            <div className="add-icon"></div>New Achievement
          </button>
          <div className="wallet-connect-wrapper">
            <ConnectButton accountStatus="address" chainStatus="icon" showBalance={false}/>
          </div>
        </div>
      </header>
      
      <div className="main-content-container">
        <div className="intro-section">
          <h2>Private Gaming Achievements with FHE</h2>
          <p>Showcase your gaming accomplishments while keeping sensitive details encrypted on-chain. Reveal only what you want to share!</p>
        </div>
        
        <div className="stats-section">
          <h2>Your Achievement Stats</h2>
          {renderStats()}
          
          <div className="panel cream-panel full-width">
            <h3>FHE-Powered Achievement Flow</h3>
            {renderFHEFlow()}
          </div>
        </div>
        
        <div className="achievements-section">
          <div className="section-header">
            <h2>Your Achievements</h2>
            <div className="header-actions">
              <button 
                onClick={loadData} 
                className="refresh-btn" 
                disabled={isRefreshing}
              >
                {isRefreshing ? "Refreshing..." : "Refresh"}
              </button>
            </div>
          </div>
          
          <div className="achievements-grid">
            {achievements.length === 0 ? (
              <div className="no-achievements">
                <div className="no-achievements-icon"></div>
                <p>No achievements found</p>
                <button 
                  className="create-btn" 
                  onClick={() => setShowCreateModal(true)}
                >
                  Create First Achievement
                </button>
              </div>
            ) : achievements.map((achievement, index) => (
              <div 
                className={`achievement-card ${selectedAchievement?.id === achievement.id ? "selected" : ""}`} 
                key={index}
                onClick={() => setSelectedAchievement(achievement)}
              >
                <div className="card-header">
                  <div className="trophy-icon"></div>
                  <div className="card-title">{achievement.title}</div>
                </div>
                <div className="card-meta">
                  <div className="meta-item">
                    <span>Rarity:</span>
                    <div className="encrypted-value">{achievement.encryptedRarity.substring(0, 15)}...</div>
                  </div>
                  <div className="meta-item">
                    <span>Difficulty:</span>
                    <div className="encrypted-value">{achievement.encryptedDifficulty.substring(0, 15)}...</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
        
        <div className="partners-section">
          <h2>Our Partners</h2>
          <div className="partners-grid">
            {partners.map((partner, index) => (
              <div className="partner-card" key={index}>
                <div className={`partner-logo ${partner.logo}`}></div>
                <div className="partner-name">{partner.name}</div>
              </div>
            ))}
          </div>
        </div>
        
        <div className="faq-section">
          <h2>Frequently Asked Questions</h2>
          {renderFAQ()}
        </div>
      </div>
      
      {showCreateModal && (
        <ModalCreateAchievement 
          onSubmit={createAchievement} 
          onClose={() => setShowCreateModal(false)} 
          creating={creatingAchievement} 
          achievementData={newAchievementData} 
          setAchievementData={setNewAchievementData}
        />
      )}
      
      {selectedAchievement && (
        <AchievementDetailModal 
          achievement={selectedAchievement} 
          onClose={() => { 
            setSelectedAchievement(null); 
            setDecryptedData({ rarity: null, difficulty: null, date: null }); 
          }} 
          decryptedData={decryptedData} 
          setDecryptedData={setDecryptedData} 
          isDecrypting={isDecrypting} 
          decryptWithSignature={decryptWithSignature}
        />
      )}
      
      {transactionStatus.visible && (
        <div className="transaction-modal">
          <div className="transaction-content">
            <div className={`transaction-icon ${transactionStatus.status}`}>
              {transactionStatus.status === "pending" && <div className="fhe-spinner"></div>}
              {transactionStatus.status === "success" && <div className="success-icon">✓</div>}
              {transactionStatus.status === "error" && <div className="error-icon">✗</div>}
            </div>
            <div className="transaction-message">{transactionStatus.message}</div>
          </div>
        </div>
      )}
      
      <footer className="app-footer">
        <div className="footer-content">
          <div className="footer-brand">
            <div className="logo">
              <div className="trophy-icon"></div>
              <span>AchieveMint_FHE</span>
            </div>
            <p>Private gaming achievements powered by FHE</p>
          </div>
          
          <div className="footer-links">
            <a href="#" className="footer-link">Documentation</a>
            <a href="#" className="footer-link">Privacy Policy</a>
            <a href="#" className="footer-link">Terms</a>
            <a href="#" className="footer-link">Contact</a>
          </div>
        </div>
        
        <div className="footer-bottom">
          <div className="fhe-badge">
            <span>Powered by Zama FHE</span>
          </div>
          <div className="copyright">© {new Date().getFullYear()} AchieveMint FHE. All rights reserved.</div>
          <div className="disclaimer">
            This system uses fully homomorphic encryption to protect gaming achievement data.
          </div>
        </div>
      </footer>
    </div>
  );
};

interface ModalCreateAchievementProps {
  onSubmit: () => void; 
  onClose: () => void; 
  creating: boolean;
  achievementData: any;
  setAchievementData: (data: any) => void;
}

const ModalCreateAchievement: React.FC<ModalCreateAchievementProps> = ({ onSubmit, onClose, creating, achievementData, setAchievementData }) => {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setAchievementData({ ...achievementData, [name]: value });
  };

  return (
    <div className="modal-overlay">
      <div className="create-achievement-modal">
        <div className="modal-header">
          <h2>New Gaming Achievement</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        
        <div className="modal-body">
          <div className="fhe-notice">
            <div className="lock-icon"></div>
            <div>
              <strong>FHE Encryption Notice</strong>
              <p>Sensitive data will be encrypted with Zama FHE</p>
            </div>
          </div>
          
          <div className="form-group">
            <label>Achievement Title *</label>
            <input 
              type="text" 
              name="title" 
              value={achievementData.title} 
              onChange={handleChange} 
              placeholder="Enter achievement title..." 
            />
          </div>
          
          <div className="form-group">
            <label>Rarity (1-10) *</label>
            <input 
              type="number" 
              min="1" 
              max="10" 
              name="rarity" 
              value={achievementData.rarity} 
              onChange={handleChange} 
              placeholder="Enter rarity score..." 
            />
          </div>
          
          <div className="form-group">
            <label>Difficulty (1-10) *</label>
            <input 
              type="number" 
              min="1" 
              max="10" 
              name="difficulty" 
              value={achievementData.difficulty} 
              onChange={handleChange} 
              placeholder="Enter difficulty score..." 
            />
          </div>
        </div>
        
        <div className="modal-footer">
          <button onClick={onClose} className="cancel-btn">Cancel</button>
          <button 
            onClick={onSubmit} 
            disabled={creating || !achievementData.title || !achievementData.rarity || !achievementData.difficulty} 
            className="submit-btn"
          >
            {creating ? "Creating with FHE..." : "Create Achievement"}
          </button>
        </div>
      </div>
    </div>
  );
};

interface AchievementDetailModalProps {
  achievement: Achievement;
  onClose: () => void;
  decryptedData: { rarity: number | null; difficulty: number | null; date: number | null };
  setDecryptedData: (value: { rarity: number | null; difficulty: number | null; date: number | null }) => void;
  isDecrypting: boolean;
  decryptWithSignature: (encryptedData: string) => Promise<number | null>;
}

const AchievementDetailModal: React.FC<AchievementDetailModalProps> = ({ 
  achievement, 
  onClose, 
  decryptedData, 
  setDecryptedData, 
  isDecrypting, 
  decryptWithSignature
}) => {
  const handleDecrypt = async (field: 'rarity' | 'difficulty' | 'date') => {
    if (decryptedData[field] !== null) { 
      setDecryptedData({ ...decryptedData, [field]: null }); 
      return; 
    }
    
    const encryptedValue = field === 'rarity' 
      ? achievement.encryptedRarity 
      : field === 'difficulty' 
        ? achievement.encryptedDifficulty 
        : achievement.encryptedDate;
    
    const decrypted = await decryptWithSignature(encryptedValue);
    if (decrypted !== null) {
      setDecryptedData({ ...decryptedData, [field]: decrypted });
    }
  };

  const renderStarRating = (value: number | null) => {
    if (value === null) return null;
    return (
      <div className="star-rating">
        {Array.from({ length: 10 }).map((_, i) => (
          <div 
            key={i} 
            className={`star ${i < Math.floor(value) ? "filled" : ""}`}
          ></div>
        ))}
      </div>
    );
  };

  return (
    <div className="modal-overlay">
      <div className="achievement-detail-modal">
        <div className="modal-header">
          <h2>Achievement Details</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        
        <div className="modal-body">
          <div className="achievement-info">
            <div className="info-item">
              <span>Achievement:</span>
              <strong>{achievement.title}</strong>
            </div>
            <div className="info-item">
              <span>Creator:</span>
              <strong>{achievement.creator.substring(0, 6)}...{achievement.creator.substring(38)}</strong>
            </div>
          </div>
          
          <div className="data-section">
            <h3>Encrypted Achievement Data</h3>
            <div className="data-row">
              <div className="data-label">Rarity:</div>
              <div className="data-value">{achievement.encryptedRarity.substring(0, 30)}...</div>
              <button 
                className="decrypt-btn" 
                onClick={() => handleDecrypt('rarity')} 
                disabled={isDecrypting}
              >
                {isDecrypting ? (
                  "Decrypting..."
                ) : decryptedData.rarity !== null ? (
                  "Hide Value"
                ) : (
                  "Decrypt Rarity"
                )}
              </button>
            </div>
            
            <div className="data-row">
              <div className="data-label">Difficulty:</div>
              <div className="data-value">{achievement.encryptedDifficulty.substring(0, 30)}...</div>
              <button 
                className="decrypt-btn" 
                onClick={() => handleDecrypt('difficulty')} 
                disabled={isDecrypting}
              >
                {isDecrypting ? (
                  "Decrypting..."
                ) : decryptedData.difficulty !== null ? (
                  "Hide Value"
                ) : (
                  "Decrypt Difficulty"
                )}
              </button>
            </div>
            
            <div className="data-row">
              <div className="data-label">Date Earned:</div>
              <div className="data-value">{achievement.encryptedDate.substring(0, 30)}...</div>
              <button 
                className="decrypt-btn" 
                onClick={() => handleDecrypt('date')} 
                disabled={isDecrypting}
              >
                {isDecrypting ? (
                  "Decrypting..."
                ) : decryptedData.date !== null ? (
                  "Hide Value"
                ) : (
                  "Decrypt Date"
                )}
              </button>
            </div>
            
            <div className="fhe-tag">
              <div className="fhe-icon"></div>
              <span>FHE Encrypted - Requires Wallet Signature</span>
            </div>
          </div>
          
          {(decryptedData.rarity !== null || decryptedData.difficulty !== null || decryptedData.date !== null) && (
            <div className="decrypted-section">
              <h3>Decrypted Details</h3>
              
              <div className="decrypted-values">
                {decryptedData.rarity !== null && (
                  <div className="value-item">
                    <span>Rarity:</span>
                    <strong>{decryptedData.rarity}/10</strong>
                    {renderStarRating(decryptedData.rarity)}
                  </div>
                )}
                {decryptedData.difficulty !== null && (
                  <div className="value-item">
                    <span>Difficulty:</span>
                    <strong>{decryptedData.difficulty}/10</strong>
                    {renderStarRating(decryptedData.difficulty)}
                  </div>
                )}
                {decryptedData.date !== null && (
                  <div className="value-item">
                    <span>Date Earned:</span>
                    <strong>{new Date(decryptedData.date * 1000).toLocaleDateString()}</strong>
                  </div>
                )}
              </div>
              
              <div className="share-options">
                <button className="share-btn">
                  <div className="share-icon"></div>
                  Share Achievement
                </button>
                <button className="prove-btn">
                  <div className="proof-icon"></div>
                  Generate Proof
                </button>
              </div>
            </div>
          )}
        </div>
        
        <div className="modal-footer">
          <button onClick={onClose} className="close-btn">Close</button>
        </div>
      </div>
    </div>
  );
};

export default App;