// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/**
 * @title MultiSig
 * @notice A small 2-of-3 multisignature wallet. It is deployed twice: once for the Ministry (the
 *         admin of the registry) and once for the University (the issuer of the registry).
 *
 * @dev How it works, in five lines:
 *        1. One of the 3 owners PROPOSES a call (a target contract and the encoded call data).
 *           The proposal counts as that owner's first approval.
 *        2. A second, different owner APPROVES it. As soon as 2 current owners have approved,
 *           the call runs at once, from this contract's address.
 *        3. An owner can take back its approval (cancelApproval) until the call has run.
 *        4. To change an owner, the owners propose a call to replaceOwner on THIS contract, so
 *           2 owners must agree. Nobody can change the owners alone.
 *        5. Approvals are stored per address, but only the approvals of CURRENT owners are
 *           counted. When an owner is replaced, its old approvals stop counting.
 *
 *      The registry sees the multisig's address as the caller, so the address of the Ministry
 *      (or of the University) never changes, even when one of its keys is replaced.
 *
 *      This contract sends no ether: it has no receive function, no payable function, and it
 *      always calls with value 0. It has no external audit (README section 14).
 */
contract MultiSig {
    /// @notice Number of owners.
    uint256 public constant OWNER_COUNT = 3;
    /// @notice Approvals needed to run a proposal.
    uint256 public constant THRESHOLD = 2;

    /// @notice A call waiting for approvals.
    struct Proposal {
        address target; // contract to call
        bool executed; // true once the call has run (set BEFORE the call)
        bytes data; // encoded call (selector + arguments)
    }

    /// @notice The 3 current owners.
    address[OWNER_COUNT] public owners;
    /// @notice True for the 3 current owners.
    mapping(address => bool) public isOwner;
    /// @notice True for an address that was replaced. It can never become an owner again, so
    ///         its old approvals can never count again.
    mapping(address => bool) public wasReplaced;

    /// @notice Number of proposals so far, which is also the id of the last one. Ids start at 1.
    uint256 public proposalCount;
    mapping(uint256 id => Proposal) private _proposals;
    /// @notice approvedBy[id][owner] is true while `owner` approves proposal `id`.
    mapping(uint256 id => mapping(address owner => bool)) public approvedBy;

    event Proposed(uint256 indexed id, address indexed proposer, address indexed target, bytes data);
    event Approved(uint256 indexed id, address indexed owner);
    event ApprovalCancelled(uint256 indexed id, address indexed owner);
    event Executed(uint256 indexed id, address indexed target);
    event OwnerReplaced(address indexed oldOwner, address indexed newOwner);

    error InvalidOwner(); // zero address, duplicate, or an address that was replaced before
    error NotOwner();
    error OnlyMultisig(); // replaceOwner must come from this contract itself
    error UnknownProposal();
    error AlreadyApproved();
    error NotApproved();
    error AlreadyExecuted();
    error InvalidTarget(); // the target is not a contract
    error CallFailed(); // the call failed without any error data

    modifier onlyOwner() {
        if (!isOwner[msg.sender]) revert NotOwner();
        _;
    }

    /// @param initialOwners The 3 owners. They must be different and not zero.
    constructor(address[OWNER_COUNT] memory initialOwners) {
        for (uint256 i = 0; i < OWNER_COUNT; i++) {
            address o = initialOwners[i];
            if (o == address(0) || isOwner[o]) revert InvalidOwner();
            isOwner[o] = true;
            owners[i] = o;
        }
    }

    // --------------------------------------------------------------- Proposals

    /// @notice Propose a call. Only an owner. It counts as the proposer's first approval.
    /// @return id The id of the new proposal.
    function propose(address target, bytes calldata data) external onlyOwner returns (uint256 id) {
        if (target.code.length == 0) revert InvalidTarget();
        id = ++proposalCount;
        _proposals[id] = Proposal({target: target, executed: false, data: data});
        approvedBy[id][msg.sender] = true;
        emit Proposed(id, msg.sender, target, data);
        emit Approved(id, msg.sender);
        // With a threshold of 2, one approval is never enough, so nothing can run here.
    }

    /// @notice Approve a proposal. Only an owner, once per owner. The second approval runs the call.
    function approve(uint256 id) external onlyOwner {
        Proposal storage p = _get(id);
        if (p.executed) revert AlreadyExecuted();
        if (approvedBy[id][msg.sender]) revert AlreadyApproved();
        approvedBy[id][msg.sender] = true;
        emit Approved(id, msg.sender);
        if (approvals(id) >= THRESHOLD) _execute(id, p);
    }

    /// @notice Take back your approval, as long as the proposal has not run.
    function cancelApproval(uint256 id) external onlyOwner {
        Proposal storage p = _get(id);
        if (p.executed) revert AlreadyExecuted();
        if (!approvedBy[id][msg.sender]) revert NotApproved();
        approvedBy[id][msg.sender] = false;
        emit ApprovalCancelled(id, msg.sender);
    }

    // ------------------------------------------------------------------ Owners

    /// @notice Replace one owner by another address (lost or stolen key).
    /// @dev Only this contract can call it, which means a proposal approved by 2 owners
    ///      (target = this contract, data = encoded replaceOwner call).
    function replaceOwner(address oldOwner, address newOwner) external {
        if (msg.sender != address(this)) revert OnlyMultisig();
        if (!isOwner[oldOwner]) revert NotOwner();
        if (newOwner == address(0) || isOwner[newOwner] || wasReplaced[newOwner]) revert InvalidOwner();

        for (uint256 i = 0; i < OWNER_COUNT; i++) {
            if (owners[i] == oldOwner) owners[i] = newOwner;
        }
        isOwner[oldOwner] = false;
        wasReplaced[oldOwner] = true; // its approvals are ignored from now on, and for ever
        isOwner[newOwner] = true;
        emit OwnerReplaced(oldOwner, newOwner);
    }

    // ------------------------------------------------------------------- Views

    /// @notice Number of approvals of proposal `id` that come from CURRENT owners.
    function approvals(uint256 id) public view returns (uint256 count) {
        for (uint256 i = 0; i < OWNER_COUNT; i++) {
            if (approvedBy[id][owners[i]]) count++;
        }
    }

    /// @notice Read a proposal: target, call data, whether it has run, and its counted approvals.
    function getProposal(uint256 id)
        external
        view
        returns (address target, bytes memory data, bool executed, uint256 approvalCount)
    {
        Proposal storage p = _get(id);
        return (p.target, p.data, p.executed, approvals(id));
    }

    /// @notice The 3 current owners.
    function getOwners() external view returns (address[OWNER_COUNT] memory) {
        return owners;
    }

    // ---------------------------------------------------------------- Internal

    function _get(uint256 id) private view returns (Proposal storage) {
        if (id == 0 || id > proposalCount) revert UnknownProposal();
        return _proposals[id];
    }

    /// @dev Marks the proposal as executed BEFORE the external call, so it can never run twice.
    ///      If the call fails, the whole transaction reverts (the mark and the approval are
    ///      undone) and the original error of the target is passed on unchanged.
    function _execute(uint256 id, Proposal storage p) private {
        p.executed = true;
        (bool ok, bytes memory ret) = p.target.call(p.data); // value is always 0
        if (!ok) {
            if (ret.length == 0) revert CallFailed();
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
        emit Executed(id, p.target);
    }
}
