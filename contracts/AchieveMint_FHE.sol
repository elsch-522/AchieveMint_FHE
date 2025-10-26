pragma solidity ^0.8.24;

import { FHE, euint32, ebool } from "@fhevm/solidity/lib/FHE.sol";
import { SepoliaConfig } from "@fhevm/solidity/config/ZamaConfig.sol";

contract AchieveMintFHE is SepoliaConfig {
    using FHE for euint32;
    using FHE for ebool;

    address public owner;
    mapping(address => bool) public isProvider;
    bool public paused;
    uint256 public cooldownSeconds;
    mapping(address => uint256) public lastSubmissionTime;
    mapping(address => uint256) public lastDecryptionRequestTime;

    struct Achievement {
        euint32 encryptedAchievementId;
        euint32 encryptedRarityScore;
        ebool encryptedIsSecret;
    }

    struct DecryptionContext {
        uint256 batchId;
        bytes32 stateHash;
        bool processed;
    }

    mapping(uint256 => mapping(address => Achievement)) public achievements;
    mapping(uint256 => mapping(address => bool)) public hasAchievementInBatch;
    mapping(uint256 => bool) public isBatchOpen;
    mapping(uint256 => bool) public isBatchClosed;
    mapping(uint256 => uint256) public batchSubmissionCount;
    mapping(uint256 => uint256) public batchDecryptionRequestCount;
    mapping(uint256 => mapping(address => bool)) public hasAddressSubmittedToBatch;
    mapping(uint256 => mapping(address => bool)) public hasAddressRequestedDecryptionFromBatch;
    mapping(uint256 => uint256) public batchCreationTimestamp;
    mapping(uint256 => uint256) public batchClosureTimestamp;
    mapping(uint256 => uint256) public batchDecryptionFinalizationCount;

    mapping(uint256 => DecryptionContext) public decryptionContexts;

    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event ProviderAdded(address indexed provider);
    event ProviderRemoved(address indexed provider);
    event ContractPaused();
    event ContractUnpaused();
    event CooldownSecondsUpdated(uint256 oldCooldownSeconds, uint256 newCooldownSeconds);
    event BatchOpened(uint256 indexed batchId);
    event BatchClosed(uint256 indexed batchId);
    event AchievementSubmitted(address indexed provider, address indexed player, uint256 indexed batchId);
    event DecryptionRequested(uint256 indexed requestId, uint256 indexed batchId, address indexed player);
    event DecryptionCompleted(uint256 indexed requestId, uint256 indexed batchId, address indexed player, uint256 achievementId, uint256 rarityScore, bool isSecret);

    error NotOwner();
    error NotProvider();
    error Paused();
    error CooldownActive();
    error BatchNotOpen();
    error BatchClosedOrDoesNotExist();
    error AchievementAlreadyExistsInBatch();
    error InvalidBatchId();
    error ReplayAttempt();
    error StateMismatch();
    error DecryptionFailed();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyProvider() {
        if (!isProvider[msg.sender]) revert NotProvider();
        _;
    }

    modifier whenNotPaused() {
        if (paused) revert Paused();
        _;
    }

    constructor() {
        owner = msg.sender;
        isProvider[owner] = true;
        cooldownSeconds = 60; // Default cooldown
        emit ProviderAdded(owner);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        address previousOwner = owner;
        owner = newOwner;
        emit OwnershipTransferred(previousOwner, newOwner);
    }

    function addProvider(address provider) external onlyOwner {
        if (!isProvider[provider]) {
            isProvider[provider] = true;
            emit ProviderAdded(provider);
        }
    }

    function removeProvider(address provider) external onlyOwner {
        if (isProvider[provider]) {
            isProvider[provider] = false;
            emit ProviderRemoved(provider);
        }
    }

    function setPaused(bool _paused) external onlyOwner {
        if (_paused != paused) {
            paused = _paused;
            if (paused) {
                emit ContractPaused();
            } else {
                emit ContractUnpaused();
            }
        }
    }

    function setCooldownSeconds(uint256 newCooldownSeconds) external onlyOwner {
        uint256 oldCooldownSeconds = cooldownSeconds;
        cooldownSeconds = newCooldownSeconds;
        emit CooldownSecondsUpdated(oldCooldownSeconds, newCooldownSeconds);
    }

    function openBatch() external onlyOwner whenNotPaused {
        uint256 batchId = block.timestamp; // Using timestamp as a simple unique batchId
        require(!isBatchOpen[batchId] && !isBatchClosed[batchId], "Batch already exists or was closed");

        isBatchOpen[batchId] = true;
        batchCreationTimestamp[batchId] = block.timestamp;
        emit BatchOpened(batchId);
    }

    function closeBatch(uint256 batchId) external onlyOwner whenNotPaused {
        if (!isBatchOpen[batchId]) revert BatchNotOpen();
        isBatchOpen[batchId] = false;
        isBatchClosed[batchId] = true;
        batchClosureTimestamp[batchId] = block.timestamp;
        emit BatchClosed(batchId);
    }

    function submitAchievement(
        address player,
        uint256 batchId,
        euint32 encryptedAchievementId,
        euint32 encryptedRarityScore,
        ebool encryptedIsSecret
    ) external onlyProvider whenNotPaused {
        if (!isBatchOpen[batchId]) revert BatchNotOpen();
        if (hasAchievementInBatch[batchId][player]) revert AchievementAlreadyExistsInBatch();
        if (block.timestamp < lastSubmissionTime[player] + cooldownSeconds) revert CooldownActive();

        _initIfNeeded(encryptedAchievementId);
        _initIfNeeded(encryptedRarityScore);
        _initIfNeeded(encryptedIsSecret);

        achievements[batchId][player] = Achievement({
            encryptedAchievementId: encryptedAchievementId,
            encryptedRarityScore: encryptedRarityScore,
            encryptedIsSecret: encryptedIsSecret
        });
        hasAchievementInBatch[batchId][player] = true;
        hasAddressSubmittedToBatch[batchId][msg.sender] = true;
        batchSubmissionCount[batchId]++;
        lastSubmissionTime[player] = block.timestamp;

        emit AchievementSubmitted(msg.sender, player, batchId);
    }

    function requestAchievementDecryption(uint256 batchId, address player) external whenNotPaused {
        if (!isBatchClosed[batchId]) revert BatchClosedOrDoesNotExist(); // Must be closed to request decryption
        if (!hasAchievementInBatch[batchId][player]) revert InvalidBatchId(); // Or more specific error
        if (block.timestamp < lastDecryptionRequestTime[player] + cooldownSeconds) revert CooldownActive();

        Achievement memory achievement = achievements[batchId][player];

        // 1. Prepare Ciphertexts
        // Order: achievementId, rarityScore, isSecret
        bytes32[] memory cts = new bytes32[](3);
        cts[0] = FHE.toBytes32(achievement.encryptedAchievementId);
        cts[1] = FHE.toBytes32(achievement.encryptedRarityScore);
        cts[2] = FHE.toBytes32(achievement.encryptedIsSecret);

        // 2. Compute State Hash
        bytes32 stateHash = _hashCiphertexts(cts);

        // 3. Request Decryption
        uint256 requestId = FHE.requestDecryption(cts, this.myCallback.selector);

        // 4. Store Context
        decryptionContexts[requestId] = DecryptionContext({
            batchId: batchId,
            stateHash: stateHash,
            processed: false
        });

        hasAddressRequestedDecryptionFromBatch[batchId][player] = true;
        batchDecryptionRequestCount[batchId]++;
        lastDecryptionRequestTime[player] = block.timestamp;

        emit DecryptionRequested(requestId, batchId, player);
    }

    function myCallback(uint256 requestId, bytes memory cleartexts, bytes memory proof) public {
        DecryptionContext memory context = decryptionContexts[requestId];

        // a. Replay Guard
        if (context.processed) revert ReplayAttempt();

        // b. State Verification
        // Rebuild cts in the exact same order as in requestAchievementDecryption
        bytes32[] memory currentCts = new bytes32[](3);
        currentCts[0] = FHE.toBytes32(achievements[context.batchId][msg.sender].encryptedAchievementId);
        currentCts[1] = FHE.toBytes32(achievements[context.batchId][msg.sender].encryptedRarityScore);
        currentCts[2] = FHE.toBytes32(achievements[context.batchId][msg.sender].encryptedIsSecret);
        bytes32 currentStateHash = _hashCiphertexts(currentCts);

        if (currentStateHash != context.stateHash) {
            revert StateMismatch();
        }

        // c. Proof Verification
        if (!FHE.checkSignatures(requestId, cleartexts, proof)) {
            revert DecryptionFailed();
        }

        // d. Decode & Finalize
        // Cleartexts order: achievementId, rarityScore, isSecret
        uint256 achievementId = abi.decode(cleartexts, (uint256));
        // Skip first 32 bytes for the next value
        uint256 rarityScore = abi.decode(cleartexts[32:], (uint256));
        // Skip first 64 bytes for the next value
        bool isSecret = abi.decode(cleartexts[64:], (bool));

        context.processed = true;
        decryptionContexts[requestId] = context; // Update storage
        batchDecryptionFinalizationCount[context.batchId]++;

        emit DecryptionCompleted(requestId, context.batchId, msg.sender, achievementId, rarityScore, isSecret);
    }

    function _hashCiphertexts(bytes32[] memory cts) internal pure returns (bytes32) {
        return keccak256(abi.encode(cts, address(this)));
    }

    function _initIfNeeded(euint32 value) internal {
        if (!value.isInitialized()) {
            value.initialize();
        }
    }

    function _initIfNeeded(ebool value) internal {
        if (!value.isInitialized()) {
            value.initialize();
        }
    }
}