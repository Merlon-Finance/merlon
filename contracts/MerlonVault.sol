// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title XMSS-SHA2_10_256 verifier (RFC 8391, OID 0x00000001)
/// @notice n = 32, w = 16, len = 67, h = 10 (1024 one-time leaves), SHA-256 via the 0x02 precompile.
/// Signature wire format is the RFC one: idx (4) || r (32) || 67 WOTS+ chain values || 10 auth nodes = 2500 bytes.
library XMSS {
    uint256 internal constant SIG_BYTES = 2500;
    uint256 internal constant LEAVES = 1024;

    error BadSignatureLength();

    /// @return node the root recomputed from `sig`; equals the signer's root iff the signature is valid.
    /// @return idx the leaf index the signature claims.
    function computeRoot(bytes calldata sig, bytes32 message, bytes32 root, bytes32 pubSeed)
        internal
        view
        returns (bytes32 node, uint256 idx)
    {
        if (sig.length != SIG_BYTES) revert BadSignatureLength();
        assembly ("memory-safe") {
            // Scratch layout: prf input (96) | hash input (160) | WOTS public key (67 words) | out (32)
            let prf := mload(0x40)
            let hb := add(prf, 96)
            let pk := add(prf, 256)
            let out := add(pk, 2144)
            mstore(0x40, add(out, 32))

            function sha(inp, len, o) -> r {
                if iszero(staticcall(gas(), 0x02, inp, len, o, 32)) { revert(0, 0) }
                r := mload(o)
            }

            // ADRS words as a uint256: type << 128 | w4 << 96 | w5 << 64 | w6 << 32 | keyAndMask
            function chainUp(x, start, a, prf_, hb_, o) -> r {
                for { let j := start } lt(j, 15) { j := add(j, 1) } {
                    let ad := or(a, shl(32, j))
                    mstore(add(prf_, 64), ad)
                    pop(sha(prf_, 96, add(hb_, 32)))
                    mstore(add(prf_, 64), or(ad, 1))
                    let bm := sha(prf_, 96, o)
                    mstore(hb_, 0)
                    mstore(add(hb_, 64), xor(x, bm))
                    x := sha(hb_, 96, o)
                }
                r := x
            }

            function randHash(l, rgt, a, prf_, hb_, o) -> r {
                mstore(add(prf_, 64), a)
                pop(sha(prf_, 96, add(hb_, 32)))
                mstore(add(prf_, 64), or(a, 1))
                mstore(add(hb_, 64), xor(l, sha(prf_, 96, o)))
                mstore(add(prf_, 64), or(a, 2))
                mstore(add(hb_, 96), xor(rgt, sha(prf_, 96, o)))
                mstore(hb_, 1)
                r := sha(hb_, 128, o)
            }

            idx := shr(224, calldataload(sig.offset))
            if iszero(lt(idx, 1024)) { idx := 1024 }

            mstore(prf, 3)
            mstore(add(prf, 32), pubSeed)

            // M' = H_msg(r || root || toByte(idx, 32), message)
            mstore(hb, 2)
            mstore(add(hb, 32), calldataload(add(sig.offset, 4)))
            mstore(add(hb, 64), root)
            mstore(add(hb, 96), idx)
            mstore(add(hb, 128), message)
            let mp := sha(hb, 160, out)

            // WOTS+ public key from the 64 message digits, then the 3 checksum digits
            let otsAdrs := shl(96, idx)
            let csum := 0
            for { let i := 0 } lt(i, 64) { i := add(i, 1) } {
                let b := byte(shr(1, i), mp)
                let d := and(b, 15)
                if iszero(and(i, 1)) { d := shr(4, b) }
                csum := add(csum, sub(15, d))
                let s := calldataload(add(sig.offset, add(36, mul(i, 32))))
                mstore(add(pk, mul(i, 32)), chainUp(s, d, or(otsAdrs, shl(64, i)), prf, hb, out))
            }
            for { let i := 64 } lt(i, 67) { i := add(i, 1) } {
                let d := and(shr(mul(sub(66, i), 4), csum), 15)
                let s := calldataload(add(sig.offset, add(36, mul(i, 32))))
                mstore(add(pk, mul(i, 32)), chainUp(s, d, or(otsAdrs, shl(64, i)), prf, hb, out))
            }

            // L-tree over the 67 public key values (type 1)
            let lAdrs := or(shl(128, 1), shl(96, idx))
            let l := 67
            for { let height := 0 } gt(l, 1) { height := add(height, 1) } {
                let parents := shr(1, l)
                for { let i := 0 } lt(i, parents) { i := add(i, 1) } {
                    let p := add(pk, mul(i, 64))
                    mstore(
                        add(pk, mul(i, 32)),
                        randHash(mload(p), mload(add(p, 32)), or(lAdrs, or(shl(64, height), shl(32, i))), prf, hb, out)
                    )
                }
                if and(l, 1) { mstore(add(pk, mul(parents, 32)), mload(add(pk, mul(sub(l, 1), 32)))) }
                l := shr(1, add(l, 1))
            }

            // Authentication path up the hash tree (type 2)
            node := mload(pk)
            let tAdrs := shl(128, 2)
            for { let k := 0 } lt(k, 10) { k := add(k, 1) } {
                let auth := calldataload(add(sig.offset, add(2180, mul(k, 32))))
                let a := or(tAdrs, or(shl(64, k), shl(32, shr(add(k, 1), idx))))
                switch and(shr(k, idx), 1)
                case 0 { node := randHash(node, auth, a, prf, hb, out) }
                default { node := randHash(auth, node, a, prf, hb, out) }
            }
        }
    }

    function verify(bytes calldata sig, bytes32 message, bytes32 root, bytes32 pubSeed)
        internal
        view
        returns (bool ok, uint256 idx)
    {
        bytes32 node;
        (node, idx) = computeRoot(sig, message, root, pubSeed);
        ok = idx < LEAVES && node == root;
    }
}

interface IERC20Min {
    function transfer(address to, uint256 amount) external returns (bool);
}

/// @title Merlon vault
/// @notice Custody for one owner with two keys: the owner's wallet (ECDSA) and an offline guardian key (XMSS).
/// Either key acting alone has to wait out `delay`, and the other key can stop it. Both together act at once.
///   Owner alone:    request withdrawals, propose a new guardian, raise the delay. All wait `delay`.
///   Guardian alone: cancel any withdrawal or guardian proposal, rotate its own key, propose a new owner (waits `delay`).
///   Both:           approve a requested withdrawal instantly, change owner instantly, set any delay in bounds.
contract MerlonVault {
    uint64 public constant MIN_DELAY = 1 hours;
    uint64 public constant MAX_DELAY = 30 days;
    bytes32 public constant DOMAIN = keccak256("MerlonVault.v1");

    enum Action { None, CancelWithdrawal, ApproveWithdrawal, ProposeOwner, CancelGuardianProposal, RotateGuardian, SetOwnerNow, SetDelay }
    enum Status { None, Pending, Executed, Cancelled }

    struct Withdrawal {
        address token; // address(0) = ETH
        uint64 eta;
        uint32 epoch;
        Status status;
        address to;
        uint256 amount;
    }

    address public owner;
    uint64 public delay;
    uint32 public epoch; // bumps on owner change; withdrawals from an older epoch can no longer execute
    uint32 public nextLeaf; // guardian leaves below this index are spent

    bytes32 public guardianRoot;
    bytes32 public guardianSeed;

    address public pendingOwner;
    uint64 public pendingOwnerEta;

    bytes32 public pendingGuardianRoot;
    bytes32 public pendingGuardianSeed;
    uint64 public pendingGuardianEta;

    Withdrawal[] internal _withdrawals;
    uint256 private _lock = 1;

    event Deposited(address indexed from, uint256 amount);
    event WithdrawalRequested(uint256 indexed id, address indexed token, address indexed to, uint256 amount, uint64 eta);
    event WithdrawalExecuted(uint256 indexed id, bool approvedByGuardian);
    event WithdrawalCancelled(uint256 indexed id, bool byGuardian);
    event OwnerProposed(address indexed newOwner, uint64 eta);
    event OwnerProposalCancelled();
    event OwnerChanged(address indexed previousOwner, address indexed newOwner, uint32 epoch);
    event GuardianProposed(bytes32 root, bytes32 pubSeed, uint64 eta);
    event GuardianProposalCancelled(bool byGuardian);
    event GuardianChanged(bytes32 root, bytes32 pubSeed);
    event DelayChanged(uint64 delay);
    event GuardianLeafUsed(uint256 indexed leaf, Action action);

    error NotOwner();
    error BadAddress();
    error BadAmount();
    error BadDelay();
    error BadGuardian();
    error NotPending();
    error StaleEpoch();
    error TooEarly(uint64 eta);
    error NothingProposed();
    error BadGuardianSignature();
    error LeafSpent(uint256 leaf, uint256 nextLeaf);
    error LeafReserved();
    error TransferFailed();
    error Reentrancy();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    constructor(address owner_, bytes32 guardianRoot_, bytes32 guardianSeed_, uint64 delay_) {
        if (owner_ == address(0)) revert BadAddress();
        if (guardianRoot_ == bytes32(0)) revert BadGuardian();
        if (delay_ < MIN_DELAY || delay_ > MAX_DELAY) revert BadDelay();
        owner = owner_;
        guardianRoot = guardianRoot_;
        guardianSeed = guardianSeed_;
        delay = delay_;
        emit OwnerChanged(address(0), owner_, 0);
        emit GuardianChanged(guardianRoot_, guardianSeed_);
        emit DelayChanged(delay_);
    }

    receive() external payable {
        emit Deposited(msg.sender, msg.value);
    }

    // ---------------------------------------------------------------- views

    function withdrawalCount() external view returns (uint256) {
        return _withdrawals.length;
    }

    function withdrawal(uint256 id) external view returns (Withdrawal memory) {
        return _withdrawals[id];
    }

    /// @notice The 32-byte message the guardian signs for `action`. Bound to this chain, this vault and the current guardian key.
    function guardianDigest(Action action, bytes32 a, bytes32 b) public view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN, block.chainid, address(this), guardianRoot, action, a, b));
    }

    function withdrawalHash(uint256 id) public view returns (bytes32) {
        Withdrawal storage w = _withdrawals[id];
        return keccak256(abi.encode(w.token, w.to, w.amount, w.epoch));
    }

    // ---------------------------------------------------------------- withdrawals

    function requestWithdrawal(address token, address to, uint256 amount) external onlyOwner returns (uint256 id) {
        if (to == address(0)) revert BadAddress();
        if (amount == 0) revert BadAmount();
        uint64 eta = uint64(block.timestamp) + delay;
        id = _withdrawals.length;
        _withdrawals.push(Withdrawal({token: token, eta: eta, epoch: epoch, status: Status.Pending, to: to, amount: amount}));
        emit WithdrawalRequested(id, token, to, amount, eta);
    }

    /// @notice Anyone may execute once the delay has passed; funds only ever go to the requested recipient.
    function executeWithdrawal(uint256 id) external nonReentrant {
        Withdrawal storage w = _pendingCurrent(id);
        if (block.timestamp < w.eta) revert TooEarly(w.eta);
        _execute(id, w, false);
    }

    function cancelWithdrawal(uint256 id) external onlyOwner {
        Withdrawal storage w = _withdrawals[id];
        if (w.status != Status.Pending) revert NotPending();
        w.status = Status.Cancelled;
        emit WithdrawalCancelled(id, false);
    }

    function guardianCancelWithdrawal(uint256 id, bytes calldata sig) external {
        Withdrawal storage w = _withdrawals[id];
        if (w.status != Status.Pending) revert NotPending();
        _useGuardian(sig, Action.CancelWithdrawal, bytes32(id), withdrawalHash(id));
        w.status = Status.Cancelled;
        emit WithdrawalCancelled(id, true);
    }

    /// @notice Owner requested it, guardian approves it: executes without waiting.
    function guardianApproveWithdrawal(uint256 id, bytes calldata sig) external nonReentrant {
        Withdrawal storage w = _pendingCurrent(id);
        _useGuardian(sig, Action.ApproveWithdrawal, bytes32(id), withdrawalHash(id));
        _execute(id, w, true);
    }

    // ---------------------------------------------------------------- owner changes

    function guardianProposeOwner(address newOwner, bytes calldata sig) external {
        if (newOwner == address(0)) revert BadAddress();
        _useGuardian(sig, Action.ProposeOwner, bytes32(uint256(uint160(newOwner))), bytes32(0));
        pendingOwner = newOwner;
        pendingOwnerEta = uint64(block.timestamp) + delay;
        emit OwnerProposed(newOwner, pendingOwnerEta);
    }

    function cancelOwnerProposal() external onlyOwner {
        if (pendingOwner == address(0)) revert NothingProposed();
        _clearOwnerProposal();
        emit OwnerProposalCancelled();
    }

    function finalizeOwner() external {
        address next = pendingOwner;
        if (next == address(0)) revert NothingProposed();
        if (block.timestamp < pendingOwnerEta) revert TooEarly(pendingOwnerEta);
        _setOwner(next);
    }

    function setOwnerNow(address newOwner, bytes calldata sig) external onlyOwner {
        if (newOwner == address(0)) revert BadAddress();
        _useGuardian(sig, Action.SetOwnerNow, bytes32(uint256(uint160(newOwner))), bytes32(0));
        _setOwner(newOwner);
    }

    // ---------------------------------------------------------------- guardian changes

    function proposeGuardian(bytes32 root, bytes32 pubSeed) external onlyOwner {
        if (root == bytes32(0)) revert BadGuardian();
        pendingGuardianRoot = root;
        pendingGuardianSeed = pubSeed;
        pendingGuardianEta = uint64(block.timestamp) + delay;
        emit GuardianProposed(root, pubSeed, pendingGuardianEta);
    }

    function guardianCancelGuardianProposal(bytes calldata sig) external {
        if (pendingGuardianRoot == bytes32(0)) revert NothingProposed();
        _useGuardian(sig, Action.CancelGuardianProposal, pendingGuardianRoot, pendingGuardianSeed);
        _clearGuardianProposal();
        emit GuardianProposalCancelled(true);
    }

    function cancelGuardianProposal() external onlyOwner {
        if (pendingGuardianRoot == bytes32(0)) revert NothingProposed();
        _clearGuardianProposal();
        emit GuardianProposalCancelled(false);
    }

    function finalizeGuardian() external {
        bytes32 root = pendingGuardianRoot;
        if (root == bytes32(0)) revert NothingProposed();
        if (block.timestamp < pendingGuardianEta) revert TooEarly(pendingGuardianEta);
        _setGuardian(root, pendingGuardianSeed);
    }

    /// @notice The guardian replaces its own key, e.g. before its 1024 leaves run out. Leaf 1023 is kept for this.
    function guardianRotate(bytes32 root, bytes32 pubSeed, bytes calldata sig) external {
        if (root == bytes32(0)) revert BadGuardian();
        _useGuardian(sig, Action.RotateGuardian, root, pubSeed);
        _setGuardian(root, pubSeed);
    }

    // ---------------------------------------------------------------- delay

    function increaseDelay(uint64 newDelay) external onlyOwner {
        if (newDelay <= delay || newDelay > MAX_DELAY) revert BadDelay();
        delay = newDelay;
        emit DelayChanged(newDelay);
    }

    function setDelay(uint64 newDelay, bytes calldata sig) external onlyOwner {
        if (newDelay < MIN_DELAY || newDelay > MAX_DELAY) revert BadDelay();
        _useGuardian(sig, Action.SetDelay, bytes32(uint256(newDelay)), bytes32(0));
        delay = newDelay;
        emit DelayChanged(newDelay);
    }

    // ---------------------------------------------------------------- internals

    function _pendingCurrent(uint256 id) internal view returns (Withdrawal storage w) {
        w = _withdrawals[id];
        if (w.status != Status.Pending) revert NotPending();
        if (w.epoch != epoch) revert StaleEpoch();
    }

    function _execute(uint256 id, Withdrawal storage w, bool approved) internal {
        w.status = Status.Executed;
        emit WithdrawalExecuted(id, approved);
        if (w.token == address(0)) {
            (bool ok,) = w.to.call{value: w.amount}("");
            if (!ok) revert TransferFailed();
        } else {
            (bool ok, bytes memory ret) = w.token.call(abi.encodeCall(IERC20Min.transfer, (w.to, w.amount)));
            if (!ok || (ret.length != 0 && !abi.decode(ret, (bool))) || (ret.length == 0 && w.token.code.length == 0)) {
                revert TransferFailed();
            }
        }
    }

    function _useGuardian(bytes calldata sig, Action action, bytes32 a, bytes32 b) internal {
        (bool ok, uint256 leaf) = XMSS.verify(sig, guardianDigest(action, a, b), guardianRoot, guardianSeed);
        if (!ok) revert BadGuardianSignature();
        if (leaf < nextLeaf) revert LeafSpent(leaf, nextLeaf);
        if (action != Action.RotateGuardian && leaf == XMSS.LEAVES - 1) revert LeafReserved();
        nextLeaf = uint32(leaf + 1);
        emit GuardianLeafUsed(leaf, action);
    }

    function _setOwner(address next) internal {
        address prev = owner;
        owner = next;
        epoch += 1;
        _clearOwnerProposal();
        emit OwnerChanged(prev, next, epoch);
    }

    function _setGuardian(bytes32 root, bytes32 pubSeed) internal {
        guardianRoot = root;
        guardianSeed = pubSeed;
        nextLeaf = 0;
        _clearGuardianProposal();
        emit GuardianChanged(root, pubSeed);
    }

    function _clearOwnerProposal() internal {
        pendingOwner = address(0);
        pendingOwnerEta = 0;
    }

    function _clearGuardianProposal() internal {
        pendingGuardianRoot = bytes32(0);
        pendingGuardianSeed = bytes32(0);
        pendingGuardianEta = 0;
    }
}

/// @title Merlon vault factory
/// @notice Deploys one MerlonVault per call, owned by the caller.
contract MerlonVaultFactory {
    mapping(address => address[]) internal _vaultsOf;

    event VaultCreated(address indexed owner, address indexed vault, bytes32 guardianRoot, uint64 delay);

    function createVault(bytes32 guardianRoot, bytes32 guardianSeed, uint64 delay) external returns (address vault) {
        vault = address(new MerlonVault(msg.sender, guardianRoot, guardianSeed, delay));
        _vaultsOf[msg.sender].push(vault);
        emit VaultCreated(msg.sender, vault, guardianRoot, delay);
    }

    function vaultsOf(address owner) external view returns (address[] memory) {
        return _vaultsOf[owner];
    }
}
