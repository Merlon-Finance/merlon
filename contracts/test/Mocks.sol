// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {XMSS} from "../MerlonVault.sol";

contract MockToken {
    mapping(address => uint256) public balanceOf;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        require(balanceOf[msg.sender] >= amount, "balance");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}

contract XmssHarness {
    function computeRoot(bytes calldata sig, bytes32 message, bytes32 root, bytes32 pubSeed)
        external
        view
        returns (bytes32 node, uint256 idx)
    {
        return XMSS.computeRoot(sig, message, root, pubSeed);
    }

    function verify(bytes calldata sig, bytes32 message, bytes32 root, bytes32 pubSeed) external view returns (bool ok) {
        (ok,) = XMSS.verify(sig, message, root, pubSeed);
    }

    function verifyGas(bytes calldata sig, bytes32 message, bytes32 root, bytes32 pubSeed) external view returns (bool ok, uint256 used) {
        uint256 g = gasleft();
        (ok,) = XMSS.verify(sig, message, root, pubSeed);
        used = g - gasleft();
    }
}

contract Rejecter {
    receive() external payable {
        revert("no");
    }
}
